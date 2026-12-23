use serde::{Deserialize, Serialize};

use crate::{TransferRoute, TransferState};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferDirection {
    Outgoing,
    Incoming,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransferSessionError {
    InvalidTransition {
        from: TransferState,
        to: TransferState,
    },
}

impl std::fmt::Display for TransferSessionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidTransition { from, to } => {
                write!(f, "invalid transfer transition from {from:?} to {to:?}")
            }
        }
    }
}

impl std::error::Error for TransferSessionError {}

/// Contract-locked state machine wrapper for an individual file transfer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferSession {
    transfer_id: String,
    direction: TransferDirection,
    peer_user_id: String,
    file_name: String,
    file_size: u64,
    mime_type: Option<String>,
    route: TransferRoute,
    checksum_sha256: Option<String>,
    state: TransferState,
    bytes_transferred: u64,
    reason: Option<String>,
    error: Option<String>,
    created_at_ms: u64,
    updated_at_ms: u64,
}

impl TransferSession {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        transfer_id: impl Into<String>,
        direction: TransferDirection,
        peer_user_id: impl Into<String>,
        file_name: impl Into<String>,
        file_size: u64,
        mime_type: Option<String>,
        route: TransferRoute,
        checksum_sha256: Option<String>,
        now_ms: u64,
    ) -> Self {
        Self {
            transfer_id: transfer_id.into(),
            direction,
            peer_user_id: peer_user_id.into(),
            file_name: file_name.into(),
            file_size,
            mime_type,
            route,
            checksum_sha256,
            state: TransferState::Pending,
            bytes_transferred: 0,
            reason: None,
            error: None,
            created_at_ms: now_ms,
            updated_at_ms: now_ms,
        }
    }

    pub fn transition(
        &mut self,
        next: TransferState,
        now_ms: u64,
        reason: Option<String>,
        error: Option<String>,
    ) -> Result<(), TransferSessionError> {
        if !self.state.can_transition_to(next) {
            return Err(TransferSessionError::InvalidTransition {
                from: self.state,
                to: next,
            });
        }
        self.state = next;
        self.updated_at_ms = now_ms;
        if reason.is_some() {
            self.reason = reason;
        }
        if error.is_some() {
            self.error = error;
        }
        Ok(())
    }

    pub fn set_bytes_transferred(&mut self, bytes: u64, now_ms: u64) {
        self.bytes_transferred = bytes.min(self.file_size);
        self.updated_at_ms = now_ms;
    }

    pub fn transfer_id(&self) -> &str {
        &self.transfer_id
    }

    pub fn direction(&self) -> TransferDirection {
        self.direction
    }

    pub fn peer_user_id(&self) -> &str {
        &self.peer_user_id
    }

    pub fn file_name(&self) -> &str {
        &self.file_name
    }

    pub fn file_size(&self) -> u64 {
        self.file_size
    }

    pub fn mime_type(&self) -> Option<&str> {
        self.mime_type.as_deref()
    }

    pub fn route(&self) -> TransferRoute {
        self.route
    }

    pub fn checksum_sha256(&self) -> Option<&str> {
        self.checksum_sha256.as_deref()
    }

    pub fn state(&self) -> TransferState {
        self.state
    }

    pub fn bytes_transferred(&self) -> u64 {
        self.bytes_transferred
    }

    pub fn reason(&self) -> Option<&str> {
        self.reason.as_deref()
    }

    pub fn error(&self) -> Option<&str> {
        self.error.as_deref()
    }

    pub fn created_at_ms(&self) -> u64 {
        self.created_at_ms
    }

    pub fn updated_at_ms(&self) -> u64 {
        self.updated_at_ms
    }
}
