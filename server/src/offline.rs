//! Offline delivery: sealed files wait in storage until the recipient is back,
//! for at most seven days. See "Offline Delivery" in `docs/contracts.md`.

use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use courier_transfer::{
    protocol::{SignalingEvent, TransferRequestEvent, TransferStatusEvent},
    TransferState,
};

use crate::{
    blob::BlobStore,
    state::{AppState, WsSender},
    store::{
        offline::{InMemoryOfflineStore, OfflineFile, OfflineStore},
        transfers::TransferRecord,
    },
};

/// How long a file waits for its recipient.
pub const KEEP_MS: u64 = 7 * 24 * 60 * 60 * 1000;
/// An upload that has not finished by now never will.
pub const UPLOAD_GRACE_MS: u64 = 6 * 60 * 60 * 1000;
pub const SWEEP_EVERY: Duration = Duration::from_secs(5 * 60);
pub const DEFAULT_MAX_FILE_MB: u64 = 1024;

const PIECE: u64 = 1024 * 1024;
const TAG: u64 = 16;

/// What offline delivery needs. Without `blobs` it is switched off.
#[derive(Clone)]
pub struct Offline {
    pub store: Arc<dyn OfflineStore>,
    pub blobs: Option<Arc<dyn BlobStore>>,
    pub max_file_bytes: u64,
}

impl Default for Offline {
    fn default() -> Self {
        Self {
            store: Arc::new(InMemoryOfflineStore::new()),
            blobs: None,
            max_file_bytes: DEFAULT_MAX_FILE_MB * 1024 * 1024,
        }
    }
}

/// The size of a file once sealed: a 16-byte tag for every 1 MiB piece, and an
/// empty file still has one piece.
pub fn sealed_size(file_size: u64) -> u64 {
    file_size + TAG * file_size.div_ceil(PIECE).max(1)
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The event that offers a waiting file, or `None` when it may not be offered.
async fn offer_for(state: &AppState, file: &OfflineFile) -> Option<String> {
    if file.expires_at_ms <= now_ms() {
        return None;
    }
    let record = state
        .transfers
        .get_transfer(&file.transfer_id)
        .await
        .ok()??;
    if record.state.is_terminal() {
        return None;
    }
    let allowed = state
        .connections
        .can_transfer(&record.sender_id, &record.recipient_id)
        .await
        .unwrap_or(false);
    if !allowed {
        return None;
    }
    serde_json::to_string(&SignalingEvent::TransferRequest(TransferRequestEvent {
        transfer_id: record.transfer_id,
        from_user: Some(record.sender_id),
        to_user: Some(record.recipient_id),
        file_name: record.file_name,
        file_size: record.file_size,
        route: record.route,
        mime_type: record.mime_type,
        checksum_sha256: record.checksum_sha256,
    }))
    .ok()
}

/// Tells the recipient about a file that has just finished uploading.
pub async fn offer(state: &AppState, file: &OfflineFile) {
    if let Some(event) = offer_for(state, file).await {
        state.hub.send_to_user(&file.recipient_id, &event).await;
    }
}

/// Tells someone who has just connected about everything that waited for them.
pub async fn offer_waiting(state: &AppState, user_id: &str, tx: &WsSender) {
    let files = match state.offline.store.ready_for(user_id).await {
        Ok(files) => files,
        Err(err) => {
            eprintln!("offline: could not look up waiting files: {err}");
            return;
        }
    };
    for file in files {
        if let Some(event) = offer_for(state, &file).await {
            let _ = tx.send(event);
        }
    }
}

/// Deletes the stored file of a transfer that has ended. If storage will not
/// answer, the sweeper tries again.
pub async fn discard(state: &AppState, transfer_id: &str) {
    let store = &state.offline.store;
    let file = match store.get_file(transfer_id).await {
        Ok(Some(file)) => file,
        Ok(None) => return,
        Err(err) => {
            eprintln!("offline: could not look up a finished transfer: {err}");
            return;
        }
    };
    let deleted = match &state.offline.blobs {
        Some(blobs) => blobs.delete(&file.object_key).await,
        None => Err("storage is not set up".into()),
    };
    let done = match deleted {
        Ok(()) => store.remove_file(transfer_id).await,
        Err(err) => {
            eprintln!("offline: could not delete a stored file, will try again: {err}");
            store.sweep_again_at(transfer_id, now_ms()).await
        }
    };
    if let Err(err) = done {
        eprintln!("offline: could not update a stored file's record: {err}");
    }
}

/// Ends every transfer whose time is up, tells both sides, and deletes files.
pub async fn sweep(state: &AppState, now_ms: u64) -> Result<(), String> {
    for file in state.offline.store.due_for_sweep(now_ms).await? {
        if let Some(record) = state.transfers.get_transfer(&file.transfer_id).await? {
            if !record.state.is_terminal() {
                expire(state, &record, file.ready).await;
            }
        }
        discard(state, &file.transfer_id).await;
    }
    Ok(())
}

async fn expire(state: &AppState, record: &TransferRecord, was_ready: bool) {
    // Accepted, but the download never finished in time.
    let begun = record.state != TransferState::Pending;
    let status = TransferStatusEvent {
        transfer_id: record.transfer_id.clone(),
        state: if begun { TransferState::Failed } else { TransferState::Expired },
        bytes_transferred: 0,
        total_bytes: Some(record.file_size),
        error: begun.then(|| "It was not downloaded within 7 days.".to_string()),
        reason: None,
        route: None,
    };
    if let Err(err) = state.transfers.record_status_event(&status).await {
        eprintln!("offline: could not record an expired transfer: {err}");
    }
    let Ok(event) = serde_json::to_string(&SignalingEvent::TransferStatus(status)) else {
        return;
    };
    state.hub.send_to_user(&record.sender_id, &event).await;
    if was_ready {
        state.hub.send_to_user(&record.recipient_id, &event).await;
    }
}
