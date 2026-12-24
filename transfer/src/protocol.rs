use serde::{Deserialize, Serialize};

use crate::{TransferRoute, TransferState};

/// Reason included when declining a transfer request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeclineReason {
    Declined,
    Busy,
    Offline,
}

/// WebRTC ICE candidate descriptor exchanged over `rtc:signal`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IceCandidateInit {
    pub candidate: String,
    #[serde(rename = "sdpMid", skip_serializing_if = "Option::is_none")]
    pub sdp_mid: Option<String>,
    #[serde(rename = "sdpMLineIndex", skip_serializing_if = "Option::is_none")]
    pub sdp_mline_index: Option<u16>,
    #[serde(rename = "usernameFragment", skip_serializing_if = "Option::is_none")]
    pub username_fragment: Option<String>,
}

/// SDP Offer/Answer or ICE candidate payload for `rtc:signal`.
/// `attempt` is absent on the first try, and `2` on the relay retry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum RtcSignalPayload {
    Offer {
        sdp: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        attempt: Option<u8>,
    },
    Answer {
        sdp: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        attempt: Option<u8>,
    },
    IceCandidate {
        candidate: IceCandidateInit,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        attempt: Option<u8>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PresenceUpdateEvent {
    pub user_id: String,
    pub online: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferRequestEvent {
    pub transfer_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_user: Option<String>,
    pub file_name: String,
    pub file_size: u64,
    pub route: TransferRoute,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferResponseEvent {
    pub transfer_id: String,
    pub accepted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<DeclineReason>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RtcSignalEvent {
    pub transfer_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_user: Option<String>,
    pub payload: RtcSignalPayload,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferStatusEvent {
    pub transfer_id: String,
    pub state: TransferState,
    pub bytes_transferred: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The route the bytes really take, sent once the peers are connected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route: Option<TransferRoute>,
}

/// Top-level WebSocket event envelope aligned with `docs/contracts.md`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", content = "data")]
pub enum SignalingEvent {
    #[serde(rename = "presence:update")]
    PresenceUpdate(PresenceUpdateEvent),
    #[serde(rename = "transfer:request")]
    TransferRequest(TransferRequestEvent),
    #[serde(rename = "transfer:response")]
    TransferResponse(TransferResponseEvent),
    #[serde(rename = "rtc:signal")]
    RtcSignal(RtcSignalEvent),
    #[serde(rename = "transfer:status")]
    TransferStatus(TransferStatusEvent),
}

/// Control messages sent over the ordered binary `RTCDataChannel`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum DataChannelControlMessage {
    Meta {
        #[serde(rename = "transferId")]
        transfer_id: String,
        name: String,
        size: u64,
        #[serde(rename = "mimeType")]
        mime_type: String,
        #[serde(rename = "totalChunks")]
        total_chunks: u32,
        #[serde(rename = "chunkSize")]
        chunk_size: usize,
        #[serde(rename = "checksumSha256", skip_serializing_if = "Option::is_none")]
        checksum_sha256: Option<String>,
    },
    Eof {
        #[serde(rename = "transferId")]
        transfer_id: String,
        #[serde(rename = "totalChunks")]
        total_chunks: u32,
        #[serde(rename = "totalBytes")]
        total_bytes: u64,
        #[serde(rename = "checksumSha256", skip_serializing_if = "Option::is_none")]
        checksum_sha256: Option<String>,
    },
    Ack {
        #[serde(rename = "transferId")]
        transfer_id: String,
        ok: bool,
        #[serde(rename = "checksumSha256", skip_serializing_if = "Option::is_none")]
        checksum_sha256: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}
