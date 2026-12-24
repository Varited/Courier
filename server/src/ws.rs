use std::time::Duration;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use courier_transfer::{
    protocol::{
        DeclineReason, PresenceUpdateEvent, RtcSignalEvent, SignalingEvent, TransferRequestEvent,
        TransferResponseEvent, TransferStatusEvent,
    },
    TransferRoute, TransferState,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::mpsc;

use crate::{
    auth::extract_bearer_token, offline, state::AppState, store::transfers::NewTransferRecord,
};

/// A lid that closes says no goodbye. Whoever leaves this many seconds of pings
/// unanswered is gone, and files for them go to storage.
const PING_EVERY: Duration = Duration::from_secs(25);
const SILENCE_MEANS_GONE: Duration = Duration::from_secs(60);

#[derive(Debug, Deserialize)]
pub struct WsAuthQuery {
    pub token: Option<String>,
}

/// WebSocket upgrade endpoint (`/ws`). Authenticates via `Authorization: Bearer` or `?token=`.
pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WsAuthQuery>,
) -> impl IntoResponse {
    let token = extract_bearer_token(&headers)
        .map(str::to_string)
        .or(query.token);

    let Some(token) = token else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "missing auth token" })),
        )
            .into_response();
    };

    let user_id = match state.auth.authenticate(&token).await {
        Ok(uid) => uid,
        Err(err) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": err.to_string() })),
            )
                .into_response();
        }
    };

    ws.on_upgrade(move |socket| handle_socket(socket, state, user_id))
        .into_response()
}

async fn handle_socket(socket: WebSocket, state: AppState, user_id: String) {
    let (mut ws_sink, mut ws_stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let conn_id = state.hub.register(&user_id, tx.clone()).await;
    let _ = state.signaling.set_online(&user_id, true).await;

    if let Ok(presence_json) = serde_json::to_string(&SignalingEvent::PresenceUpdate(
        PresenceUpdateEvent {
            user_id: user_id.clone(),
            online: true,
        },
    )) {
        state
            .hub
            .broadcast_except(&user_id, &presence_json)
            .await;
    }

    send_presence_snapshot(&state, &user_id, &tx).await;
    offline::offer_waiting(&state, &user_id, &tx).await;

    let send_task = tokio::spawn(async move {
        let mut ping = tokio::time::interval_at(tokio::time::Instant::now() + PING_EVERY, PING_EVERY);
        loop {
            let message = tokio::select! {
                text = rx.recv() => match text {
                    Some(text) => Message::Text(text),
                    None => break,
                },
                _ = ping.tick() => Message::Ping(Vec::new()),
            };
            if ws_sink.send(message).await.is_err() {
                break;
            }
        }
    });

    while let Ok(Some(Ok(msg))) = tokio::time::timeout(SILENCE_MEANS_GONE, ws_stream.next()).await {
        match msg {
            // Presence in Redis runs out unless it is renewed.
            Message::Pong(_) => {
                let _ = state.signaling.set_online(&user_id, true).await;
            }
            Message::Text(text) => {
                if let Err(err_msg) = process_text_message(&state, &user_id, &tx, &text).await {
                    let _ = tx.send(err_msg);
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    let is_now_offline = state.hub.unregister(&user_id, conn_id).await;
    if is_now_offline {
        let _ = state.signaling.set_online(&user_id, false).await;
        if let Ok(presence_json) = serde_json::to_string(&SignalingEvent::PresenceUpdate(
            PresenceUpdateEvent {
                user_id: user_id.clone(),
                online: false,
            },
        )) {
            state
                .hub
                .broadcast_except(&user_id, &presence_json)
                .await;
        }
    }

    send_task.abort();
}

/// Who is online already. After this, only changes are sent.
async fn send_presence_snapshot(
    state: &AppState,
    user_id: &str,
    tx: &mpsc::UnboundedSender<String>,
) {
    let Ok(lists) = state.services.connection_store.list_for_user(user_id).await else {
        return;
    };
    for connection in lists.accepted {
        let peer_id = if connection.requester_id == user_id {
            connection.recipient_id
        } else {
            connection.requester_id
        };
        let online = state.signaling.is_online(&peer_id).await.unwrap_or(false);
        let event = SignalingEvent::PresenceUpdate(PresenceUpdateEvent {
            user_id: peer_id,
            online,
        });
        if let Ok(json) = serde_json::to_string(&event) {
            let _ = tx.send(json);
        }
    }
}

async fn process_text_message(
    state: &AppState,
    sender_id: &str,
    sender_tx: &mpsc::UnboundedSender<String>,
    raw: &str,
) -> Result<(), String> {
    let event: SignalingEvent = serde_json::from_str(raw)
        .map_err(|e| failed_status_json("unknown", format!("invalid signaling payload: {e}")))?;

    match event {
        SignalingEvent::TransferRequest(req) => {
            handle_transfer_request(state, sender_id, sender_tx, req).await
        }
        SignalingEvent::TransferResponse(resp) => {
            handle_transfer_response(state, sender_id, resp).await
        }
        SignalingEvent::RtcSignal(sig) => handle_rtc_signal(state, sender_id, sig).await,
        SignalingEvent::TransferStatus(status) => {
            handle_transfer_status(state, sender_id, status).await
        }
        SignalingEvent::PresenceUpdate(_) => Ok(()),
    }
}

async fn handle_transfer_request(
    state: &AppState,
    sender_id: &str,
    sender_tx: &mpsc::UnboundedSender<String>,
    mut req: TransferRequestEvent,
) -> Result<(), String> {
    if req.route == TransferRoute::Offline {
        return Err(failed_status_json(
            &req.transfer_id,
            "offline files start at POST /api/v1/offline",
        ));
    }
    let recipient_id = req
        .to_user
        .clone()
        .ok_or_else(|| failed_status_json(&req.transfer_id, "missing to_user"))?;

    let allowed = state
        .connections
        .can_transfer(sender_id, &recipient_id)
        .await
        .map_err(|e| failed_status_json(&req.transfer_id, e))?;

    if !allowed {
        return Err(failed_status_json(
            &req.transfer_id,
            "transfer blocked by connection policy",
        ));
    }

    let recipient_online = state
        .signaling
        .is_online(&recipient_id)
        .await
        .unwrap_or(false);

    if req.route == TransferRoute::Direct && !recipient_online {
        // With storage, the sender carries on with this same transfer at
        // POST /offline, which records it. Without, it ends here.
        if state.offline.blobs.is_none() {
            let _ = state
                .transfers
                .create_transfer(NewTransferRecord {
                    transfer_id: req.transfer_id.clone(),
                    sender_id: sender_id.to_string(),
                    recipient_id: recipient_id.clone(),
                    file_name: req.file_name.clone(),
                    file_size: req.file_size,
                    mime_type: req.mime_type.clone(),
                    route: TransferRoute::Offline,
                    checksum_sha256: req.checksum_sha256.clone(),
                })
                .await;
            let _ = state
                .transfers
                .record_status_event(&TransferStatusEvent {
                    transfer_id: req.transfer_id.clone(),
                    state: TransferState::Declined,
                    bytes_transferred: 0,
                    total_bytes: Some(req.file_size),
                    error: None,
                    reason: Some("offline".to_string()),
                    route: None,
                })
                .await;
        }

        let offline_resp = SignalingEvent::TransferResponse(TransferResponseEvent {
            transfer_id: req.transfer_id,
            accepted: false,
            reason: Some(DeclineReason::Offline),
        });
        if let Ok(json) = serde_json::to_string(&offline_resp) {
            let _ = sender_tx.send(json);
        }
        return Ok(());
    }

    state
        .transfers
        .create_transfer(NewTransferRecord {
            transfer_id: req.transfer_id.clone(),
            sender_id: sender_id.to_string(),
            recipient_id: recipient_id.clone(),
            file_name: req.file_name.clone(),
            file_size: req.file_size,
            mime_type: req.mime_type.clone(),
            route: req.route,
            checksum_sha256: req.checksum_sha256.clone(),
        })
        .await
        .map_err(|e| failed_status_json(&req.transfer_id, e))?;

    // Always stamp authenticated sender server-side.
    req.from_user = Some(sender_id.to_string());
    let serialized = serde_json::to_string(&SignalingEvent::TransferRequest(req))
        .map_err(|e| failed_status_json("unknown", e.to_string()))?;

    state.hub.send_to_user(&recipient_id, &serialized).await;
    Ok(())
}

async fn handle_transfer_response(
    state: &AppState,
    actor_id: &str,
    resp: TransferResponseEvent,
) -> Result<(), String> {
    let record = state
        .transfers
        .get_transfer(&resp.transfer_id)
        .await
        .map_err(|e| failed_status_json(&resp.transfer_id, e))?
        .ok_or_else(|| failed_status_json(&resp.transfer_id, "transfer not found"))?;

    if record.recipient_id != actor_id {
        return Err(failed_status_json(
            &resp.transfer_id,
            "only the recipient may accept or decline",
        ));
    }

    // A stored file whose download broke off is offered again, so it can be
    // answered again.
    let again = record.route == TransferRoute::Offline
        && matches!(record.state, TransferState::Accepted | TransferState::Transferring);
    if again && resp.accepted {
        return Ok(());
    }
    if again {
        let cancelled = TransferStatusEvent {
            transfer_id: resp.transfer_id,
            state: TransferState::Cancelled,
            bytes_transferred: 0,
            total_bytes: Some(record.file_size),
            error: None,
            reason: Some("declined".to_string()),
            route: None,
        };
        return handle_transfer_status(state, actor_id, cancelled).await;
    }

    let next_state = if resp.accepted {
        TransferState::Accepted
    } else {
        TransferState::Declined
    };

    if !record.state.can_transition_to(next_state) {
        return Err(failed_status_json(
            &resp.transfer_id,
            format!(
                "invalid transition from {:?} to {:?}",
                record.state, next_state
            ),
        ));
    }

    let reason_str = resp.reason.map(|r| match r {
        DeclineReason::Declined => "declined".to_string(),
        DeclineReason::Busy => "busy".to_string(),
        DeclineReason::Offline => "offline".to_string(),
    });

    let _ = state
        .transfers
        .record_status_event(&TransferStatusEvent {
            transfer_id: resp.transfer_id.clone(),
            state: next_state,
            bytes_transferred: record.bytes_transferred,
            total_bytes: Some(record.file_size),
            error: None,
            reason: reason_str,
            route: None,
        })
        .await;

    if !resp.accepted {
        offline::discard(state, &resp.transfer_id).await;
        let _ = state
            .signaling
            .delete_transfer_signals(&resp.transfer_id)
            .await;
    }

    let serialized = serde_json::to_string(&SignalingEvent::TransferResponse(resp.clone()))
        .map_err(|e| failed_status_json(&resp.transfer_id, e.to_string()))?;
    state.hub.send_to_user(&record.sender_id, &serialized).await;
    // The recipient's other windows and devices can stop offering it.
    state.hub.send_to_user(actor_id, &serialized).await;

    // Drain any SDP/ICE signals queued for the recipient once accepted.
    if resp.accepted {
        if let Ok(queued) = state
            .signaling
            .drain_rtc_signals(&resp.transfer_id, actor_id)
            .await
        {
            for item in queued {
                let evt = SignalingEvent::RtcSignal(RtcSignalEvent {
                    transfer_id: item.transfer_id,
                    from_user: Some(item.from_user),
                    to_user: Some(actor_id.to_string()),
                    payload: item.payload,
                });
                if let Ok(sig_json) = serde_json::to_string(&evt) {
                    state.hub.send_to_user(actor_id, &sig_json).await;
                }
            }
        }
    }

    Ok(())
}

async fn handle_rtc_signal(
    state: &AppState,
    sender_id: &str,
    mut sig: RtcSignalEvent,
) -> Result<(), String> {
    let record = state
        .transfers
        .get_transfer(&sig.transfer_id)
        .await
        .map_err(|e| failed_status_json(&sig.transfer_id, e))?
        .ok_or_else(|| failed_status_json(&sig.transfer_id, "transfer not found"))?;

    let target = if record.sender_id == sender_id {
        record.recipient_id.clone()
    } else if record.recipient_id == sender_id {
        record.sender_id.clone()
    } else {
        return Err(failed_status_json(
            &sig.transfer_id,
            "not a participant in transfer",
        ));
    };

    if record.state.is_terminal() {
        return Err(failed_status_json(
            &sig.transfer_id,
            "cannot relay signaling for terminal transfer",
        ));
    }

    let allowed = state
        .connections
        .can_transfer(sender_id, &target)
        .await
        .map_err(|e| failed_status_json(&sig.transfer_id, e))?;
    if !allowed {
        return Err(failed_status_json(
            &sig.transfer_id,
            "transfer blocked by connection policy",
        ));
    }

    sig.from_user = Some(sender_id.to_string());
    sig.to_user = Some(target.clone());

    let serialized = serde_json::to_string(&SignalingEvent::RtcSignal(sig.clone()))
        .map_err(|e| failed_status_json(&sig.transfer_id, e.to_string()))?;

    let delivered = state.hub.send_to_user(&target, &serialized).await;
    if !delivered {
        // Buffer SDP/ICE in Redis (with TTL) if peer temporarily reconnecting.
        let _ = state
            .signaling
            .push_rtc_signal(&sig.transfer_id, &target, sender_id, &sig.payload)
            .await;
    }

    Ok(())
}

async fn handle_transfer_status(
    state: &AppState,
    actor_id: &str,
    mut status: TransferStatusEvent,
) -> Result<(), String> {
    let record = state
        .transfers
        .get_transfer(&status.transfer_id)
        .await
        .map_err(|e| failed_status_json(&status.transfer_id, e))?
        .ok_or_else(|| failed_status_json(&status.transfer_id, "transfer not found"))?;

    let peer_id = if record.sender_id == actor_id {
        record.recipient_id.clone()
    } else if record.recipient_id == actor_id {
        record.sender_id.clone()
    } else {
        return Err(failed_status_json(
            &status.transfer_id,
            "not a participant in transfer",
        ));
    };

    if record.state != status.state && !record.state.can_transition_to(status.state) {
        return Err(failed_status_json(
            &status.transfer_id,
            format!(
                "invalid transition from {:?} to {:?}",
                record.state, status.state
            ),
        ));
    }

    if record.route == TransferRoute::Offline {
        // Only the person who has the file can say that it arrived.
        if status.state == TransferState::Completed && record.recipient_id != actor_id {
            return Err(failed_status_json(
                &status.transfer_id,
                "only the recipient may complete an offline transfer",
            ));
        }
        status.route = None;
    } else if record.sender_id != actor_id || status.route == Some(TransferRoute::Offline) {
        status.route = None;
    }

    let _ = state.transfers.record_status_event(&status).await;

    if status.state.is_terminal() {
        offline::discard(state, &status.transfer_id).await;
        let _ = state
            .signaling
            .delete_transfer_signals(&status.transfer_id)
            .await;
    }

    let serialized = serde_json::to_string(&SignalingEvent::TransferStatus(status))
        .map_err(|e| failed_status_json(&record.transfer_id, e.to_string()))?;
    state.hub.send_to_user(&peer_id, &serialized).await;

    Ok(())
}

fn failed_status_json(transfer_id: &str, message: impl Into<String>) -> String {
    let evt = SignalingEvent::TransferStatus(TransferStatusEvent {
        transfer_id: transfer_id.to_string(),
        state: TransferState::Failed,
        bytes_transferred: 0,
        total_bytes: None,
        error: Some(message.into()),
        reason: None,
        route: None,
    });
    serde_json::to_string(&evt).unwrap_or_else(|_| "{}".to_string())
}
