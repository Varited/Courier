use std::{collections::HashSet, sync::Arc};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use courier_transfer::{TransferRoute, TransferState};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::{
    auth::{extract_bearer_token, hash_session_token},
    blob::BlobStore,
    offline::{self, now_ms, sealed_size, KEEP_MS, UPLOAD_GRACE_MS},
    routes::authenticate_http,
    state::AppState,
    store::{
        new_id,
        offline::{DeviceKey, OfflineFile, SealedKey, MAX_DEVICE_KEYS},
        transfers::{NewTransferRecord, TransferRecord},
    },
};

type Answer = Result<Response, Response>;

fn refuse(status: StatusCode, message: impl std::fmt::Display) -> Response {
    (status, Json(json!({ "error": message.to_string() }))).into_response()
}

/// For faults that are ours. The details go in the log, not over the wire.
fn broken(err: String) -> Response {
    eprintln!("offline: {err}");
    refuse(StatusCode::INTERNAL_SERVER_ERROR, "something went wrong")
}

async fn who(state: &AppState, headers: &HeaderMap) -> Result<String, Response> {
    authenticate_http(state, headers)
        .await
        .map_err(IntoResponse::into_response)
}

async fn must_be_connected(state: &AppState, from: &str, to: &str) -> Result<(), Response> {
    match state.connections.can_transfer(from, to).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(refuse(
            StatusCode::FORBIDDEN,
            "transfer blocked by connection policy",
        )),
        Err(err) => Err(broken(err)),
    }
}

fn storage(state: &AppState) -> Result<Arc<dyn BlobStore>, Response> {
    state.offline.blobs.clone().ok_or_else(|| {
        refuse(
            StatusCode::SERVICE_UNAVAILABLE,
            "offline delivery is not set up on this server",
        )
    })
}

/// Checks the bytes behind a base64 field without keeping them.
fn is_base64_of(raw: &str, length: usize) -> bool {
    STANDARD.decode(raw).is_ok_and(|bytes| bytes.len() == length)
}

#[derive(Debug, Deserialize)]
pub struct PutDeviceKey {
    pub public_key: String,
}

/// `PUT /api/v1/device-keys`
pub async fn put_device_key(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<PutDeviceKey>,
) -> Answer {
    let user_id = who(&state, &headers).await?;
    let session = match extract_bearer_token(&headers) {
        Some(token) => state
            .services
            .sessions
            .get_session(&hash_session_token(token))
            .await
            .map_err(|err| broken(format!("{err:?}")))?,
        None => None,
    }
    .ok_or_else(|| refuse(StatusCode::UNAUTHORIZED, "no session for this token"))?;

    let point = STANDARD
        .decode(&body.public_key)
        .ok()
        .filter(|bytes| bytes.len() == 65 && bytes[0] == 4)
        .ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "not a P-256 public key"))?;
    let key_id: String = Sha256::digest(&point)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();

    state
        .offline
        .store
        .put_device_key(
            &user_id,
            &session.device_id,
            DeviceKey {
                key_id: key_id.clone(),
                public_key: body.public_key,
            },
        )
        .await
        .map_err(broken)?;
    Ok(Json(json!({ "key_id": key_id })).into_response())
}

/// `GET /api/v1/users/:id/device-keys`
pub async fn get_device_keys(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(peer_id): Path<String>,
) -> Answer {
    let user_id = who(&state, &headers).await?;
    must_be_connected(&state, &user_id, &peer_id).await?;
    let keys = state
        .offline
        .store
        .device_keys(&peer_id)
        .await
        .map_err(broken)?;
    Ok(Json(json!({ "keys": keys })).into_response())
}

#[derive(Debug, Deserialize)]
pub struct StartOffline {
    pub transfer_id: String,
    pub to_user: String,
    pub file_name: String,
    pub file_size: u64,
    pub mime_type: Option<String>,
    pub sealed_size: u64,
    pub sealed_keys: Vec<SealedKey>,
}

/// `POST /api/v1/offline`
pub async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<StartOffline>,
) -> Answer {
    let user_id = who(&state, &headers).await?;
    let blobs = storage(&state)?;
    must_be_connected(&state, &user_id, &body.to_user).await?;

    let id_ok = (1..=64).contains(&body.transfer_id.len())
        && body
            .transfer_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !id_ok || body.file_name.is_empty() || body.file_name.len() > 1024 {
        return Err(refuse(StatusCode::BAD_REQUEST, "bad transfer_id or file_name"));
    }
    if body.file_size > state.offline.max_file_bytes {
        return Err(refuse(
            StatusCode::PAYLOAD_TOO_LARGE,
            format!(
                "Files that wait for someone can be up to {} MB.",
                state.offline.max_file_bytes / (1024 * 1024)
            ),
        ));
    }
    if body.sealed_size != sealed_size(body.file_size) {
        return Err(refuse(StatusCode::BAD_REQUEST, "sealed_size does not fit file_size"));
    }
    let well_formed = (1..=MAX_DEVICE_KEYS).contains(&body.sealed_keys.len())
        && body.sealed_keys.iter().all(|key| {
            is_base64_of(&key.ephemeral_key, 65) && is_base64_of(&key.wrapped_key, 48)
        });
    if !well_formed {
        return Err(refuse(StatusCode::BAD_REQUEST, "bad sealed_keys"));
    }
    // A device may have been signed out since the sender asked for the keys.
    let known: HashSet<String> = state
        .offline
        .store
        .device_keys(&body.to_user)
        .await
        .map_err(broken)?
        .into_iter()
        .map(|key| key.key_id)
        .collect();
    let mut sealed_keys = body.sealed_keys;
    sealed_keys.retain(|key| known.contains(&key.key_id));
    if sealed_keys.is_empty() {
        return Err(refuse(
            StatusCode::CONFLICT,
            "The file was sealed for a device they no longer use. Send it again.",
        ));
    }
    if state
        .transfers
        .get_transfer(&body.transfer_id)
        .await
        .map_err(broken)?
        .is_some()
    {
        return Err(refuse(StatusCode::CONFLICT, "transfer already exists"));
    }

    state
        .transfers
        .create_transfer(NewTransferRecord {
            transfer_id: body.transfer_id.clone(),
            sender_id: user_id,
            recipient_id: body.to_user.clone(),
            file_name: body.file_name,
            file_size: body.file_size,
            mime_type: body.mime_type,
            route: TransferRoute::Offline,
            checksum_sha256: None,
        })
        .await
        .map_err(broken)?;
    let now = now_ms();
    let file = OfflineFile {
        transfer_id: body.transfer_id,
        recipient_id: body.to_user,
        object_key: format!("offline/{}", new_id("obj")),
        sealed_size: body.sealed_size,
        sealed_keys,
        ready: false,
        sweep_at_ms: now + UPLOAD_GRACE_MS,
        expires_at_ms: now + KEEP_MS,
    };
    let answer = json!({
        "upload_url": blobs.upload_url(&file.object_key, file.sealed_size),
        "expires_at_ms": file.expires_at_ms,
    });
    eprintln!(
        "offline: upload ticket created (transfer_id={}, object_key={}, sealed_bytes={})",
        file.transfer_id, file.object_key, file.sealed_size
    );
    state.offline.store.add_file(file).await.map_err(broken)?;
    Ok((StatusCode::CREATED, Json(answer)).into_response())
}

/// The stored file and its transfer, or `404` for everyone but its two people.
async fn find(
    state: &AppState,
    user_id: &str,
    transfer_id: &str,
) -> Result<(OfflineFile, TransferRecord), Response> {
    let missing = || refuse(StatusCode::NOT_FOUND, "transfer not found");
    let record = state
        .transfers
        .get_transfer(transfer_id)
        .await
        .map_err(broken)?
        .filter(|record| record.sender_id == user_id || record.recipient_id == user_id)
        .ok_or_else(missing)?;
    if record.state == TransferState::Expired {
        return Err(refuse(StatusCode::GONE, "This file waited 7 days and was deleted."));
    }
    let file = state
        .offline
        .store
        .get_file(transfer_id)
        .await
        .map_err(broken)?
        .ok_or_else(missing)?;
    if record.state.is_terminal() {
        return Err(refuse(StatusCode::CONFLICT, "This transfer has already ended."));
    }
    if file.expires_at_ms <= now_ms() {
        return Err(refuse(StatusCode::GONE, "This file waited 7 days and was deleted."));
    }
    Ok((file, record))
}

/// `POST /api/v1/offline/:id/complete`
pub async fn complete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(transfer_id): Path<String>,
) -> Answer {
    let user_id = who(&state, &headers).await?;
    let blobs = storage(&state)?;
    let (file, record) = find(&state, &user_id, &transfer_id).await?;
    if record.sender_id != user_id {
        return Err(refuse(StatusCode::FORBIDDEN, "only the sender may do this"));
    }
    if !file.ready {
        // The sender says it is all there. Storage knows.
        let stored = blobs.size(&file.object_key).await.map_err(|err| {
            eprintln!("offline: could not check an upload: {err}");
            refuse(StatusCode::BAD_GATEWAY, "storage could not be reached")
        })?;
        if stored != Some(file.sealed_size) {
            return Err(refuse(StatusCode::CONFLICT, "the upload is not complete"));
        }
        state
            .offline
            .store
            .mark_ready(&transfer_id)
            .await
            .map_err(broken)?;
        eprintln!(
            "offline: upload verified (transfer_id={}, sealed_bytes={})",
            transfer_id, file.sealed_size
        );
        offline::offer(&state, &file).await;
    }
    Ok(Json(json!({ "expires_at_ms": file.expires_at_ms })).into_response())
}

/// `GET /api/v1/offline/:id`
pub async fn collect(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(transfer_id): Path<String>,
) -> Answer {
    let user_id = who(&state, &headers).await?;
    let blobs = storage(&state)?;
    let (file, record) = find(&state, &user_id, &transfer_id).await?;
    if record.recipient_id != user_id {
        return Err(refuse(StatusCode::FORBIDDEN, "only the recipient may do this"));
    }
    if !file.ready {
        return Err(refuse(StatusCode::CONFLICT, "the upload is not complete"));
    }
    // They may have removed or blocked each other since it was sent.
    must_be_connected(&state, &record.sender_id, &user_id).await?;
    Ok(Json(json!({
        "download_url": blobs.download_url(&file.object_key),
        "file_size": record.file_size,
        "sealed_size": file.sealed_size,
        "sealed_keys": file.sealed_keys,
    }))
    .into_response())
}
