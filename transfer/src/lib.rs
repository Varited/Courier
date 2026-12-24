use serde::{Deserialize, Serialize};

pub mod chunking;
pub mod progress;
pub mod protocol;
pub mod session;

/// Lifecycle state for a Courier file transfer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferState {
    Pending,
    Accepted,
    Declined,
    Transferring,
    Completed,
    Cancelled,
    Failed,
    Expired,
}

impl TransferState {
    /// Returns true if transitioning from `self` to `next` is valid.
    pub fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (
                Self::Pending,
                Self::Accepted
                    | Self::Declined
                    | Self::Expired
                    | Self::Cancelled
                    | Self::Failed
            ) | (
                Self::Accepted,
                Self::Transferring | Self::Cancelled | Self::Failed
            ) | (
                Self::Transferring,
                Self::Completed | Self::Cancelled | Self::Failed
            )
        )
    }

    /// Returns true if no further state transitions are permitted.
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Declined | Self::Completed | Self::Cancelled | Self::Failed | Self::Expired
        )
    }
}

/// Delivery route chosen by the hybrid transfer engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferRoute {
    Direct,
    Relay,
    Offline,
}

impl TransferRoute {
    /// Selects the best route: Direct P2P > Relay > 7-day Offline S3 storage.
    pub fn select(recipient_online: bool, p2p_reachable: bool, relay_available: bool) -> Self {
        if !recipient_online {
            Self::Offline
        } else if p2p_reachable {
            Self::Direct
        } else if relay_available {
            Self::Relay
        } else {
            Self::Offline
        }
    }
}
