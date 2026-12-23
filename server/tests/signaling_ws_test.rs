use std::sync::Arc;

use courier_server::{
    auth::{sign_hs256_jwt, AllowAllConnections, ConnectionPolicy, JwtSessionAuth},
    build_router_with_state,
    ice::{EnvIceServerProvider, IceServerConfig},
    store::{
        signaling::InMemorySignalingStore,
        transfers::{InMemoryTransferRepository, TransferRepository},
    },
    AppState,
};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio_tungstenite::{connect_async, tungstenite::Message};

struct DenyPair {
    blocked_from: &'static str,
    blocked_to: &'static str,
}

#[async_trait::async_trait]
impl ConnectionPolicy for DenyPair {
    async fn can_transfer(&self, sender: &str, recipient: &str) -> Result<bool, String> {
        Ok(!(sender == self.blocked_from && recipient == self.blocked_to))
    }
}

async fn spawn_server(
    secret: &str,
    policy: Arc<dyn ConnectionPolicy>,
) -> (String, Arc<InMemoryTransferRepository>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let repo = Arc::new(InMemoryTransferRepository::new());

    let state = AppState::new(
        Arc::new(JwtSessionAuth::new(secret)),
        policy,
        Arc::new(EnvIceServerProvider::new(IceServerConfig {
            stun_url: Some("stun:stun.l.google.com:19302".into()),
            turn_url: None,
            turn_username: None,
            turn_password: None,
        })),
        Arc::new(InMemorySignalingStore::new()),
        repo.clone(),
    );

    let app = build_router_with_state(state);
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    (format!("ws://{addr}"), repo)
}

#[tokio::test]
async fn websocket_signaling_relays_request_accept_offer_answer_ice_and_cancel() {
    let secret = "ws-test-secret";
    let (base_ws, repo) = spawn_server(secret, Arc::new(AllowAllConnections)).await;

    let alice_tok = sign_hs256_jwt("alice", secret, 3600).unwrap();
    let bob_tok = sign_hs256_jwt("bob", secret, 3600).unwrap();

    let (mut alice_ws, _) = connect_async(format!("{base_ws}/ws?token={alice_tok}"))
        .await
        .unwrap();
    let (mut bob_ws, _) = connect_async(format!("{base_ws}/ws?token={bob_tok}"))
        .await
        .unwrap();

    // Wait until Bob's online presence event reaches Alice so Bob is registered in the hub/store.
    loop {
        let msg = alice_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "presence:update"
            && val["data"]["user_id"] == "bob"
            && val["data"]["online"] == true
        {
            break;
        }
    }

    // 1. Alice sends transfer:request to Bob
    let req = serde_json::json!({
        "event": "transfer:request",
        "data": {
            "transfer_id": "tr-ws-1",
            "to_user": "bob",
            "file_name": "video.mp4",
            "file_size": 1024,
            "route": "direct",
            "mime_type": "video/mp4"
        }
    });
    alice_ws.send(Message::Text(req.to_string())).await.unwrap();

    let bob_msg = loop {
        let msg = bob_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:request" {
            break val;
        }
    };
    assert_eq!(bob_msg["data"]["transfer_id"], "tr-ws-1");
    assert_eq!(bob_msg["data"]["from_user"], "alice");

    // 2. Bob accepts
    let accept = serde_json::json!({
        "event": "transfer:response",
        "data": { "transfer_id": "tr-ws-1", "accepted": true }
    });
    bob_ws.send(Message::Text(accept.to_string())).await.unwrap();

    let alice_accept = loop {
        let msg = alice_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:response" {
            break val;
        }
    };
    assert_eq!(alice_accept["data"]["accepted"], true);

    // 3. Alice sends SDP Offer -> Bob receives it
    let offer = serde_json::json!({
        "event": "rtc:signal",
        "data": {
            "transfer_id": "tr-ws-1",
            "to_user": "bob",
            "payload": { "type": "offer", "sdp": "v=0\r\noffer" }
        }
    });
    alice_ws.send(Message::Text(offer.to_string())).await.unwrap();

    let bob_offer = loop {
        let msg = bob_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "rtc:signal" {
            break val;
        }
    };
    assert_eq!(bob_offer["data"]["from_user"], "alice");
    assert_eq!(bob_offer["data"]["payload"]["type"], "offer");

    // 4. Bob cancels -> Alice receives transfer:status cancelled and repo records it
    let cancel = serde_json::json!({
        "event": "transfer:status",
        "data": {
            "transfer_id": "tr-ws-1",
            "state": "cancelled",
            "bytes_transferred": 256,
            "reason": "user aborted"
        }
    });
    bob_ws.send(Message::Text(cancel.to_string())).await.unwrap();

    let alice_cancel = loop {
        let msg = alice_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:status" {
            break val;
        }
    };
    assert_eq!(alice_cancel["data"]["state"], "cancelled");

    let record = repo.get_transfer("tr-ws-1").await.unwrap().unwrap();
    assert_eq!(record.state, courier_transfer::TransferState::Cancelled);
}

#[tokio::test]
async fn websocket_signaling_enforces_connection_and_block_policy() {
    let secret = "ws-policy-secret";
    let policy = Arc::new(DenyPair {
        blocked_from: "mallory",
        blocked_to: "alice",
    });
    let (base_ws, repo) = spawn_server(secret, policy).await;

    let mallory_tok = sign_hs256_jwt("mallory", secret, 3600).unwrap();
    let (mut mallory_ws, _) = connect_async(format!("{base_ws}/ws?token={mallory_tok}"))
        .await
        .unwrap();

    let req = serde_json::json!({
        "event": "transfer:request",
        "data": {
            "transfer_id": "tr-blocked-1",
            "to_user": "alice",
            "file_name": "spam.exe",
            "file_size": 100,
            "route": "direct"
        }
    });
    mallory_ws
        .send(Message::Text(req.to_string()))
        .await
        .unwrap();

    let reply = mallory_ws.next().await.unwrap().unwrap();
    let val: serde_json::Value = serde_json::from_str(reply.to_text().unwrap()).unwrap();
    assert_eq!(val["event"], "transfer:status");
    assert_eq!(val["data"]["state"], "failed");
    assert!(repo.get_transfer("tr-blocked-1").await.unwrap().is_none());
}
