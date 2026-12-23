use serde::{Deserialize, Serialize};

/// Real-time progress metrics emitted on sender and receiver sides.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProgressSnapshot {
    pub transfer_id: String,
    pub bytes_transferred: u64,
    pub total_bytes: u64,
    pub percentage: f64,
    pub speed_bps: f64,
    pub eta_seconds: Option<f64>,
}

/// Tracks transfer throughput, completion percentage, and ETA.
#[derive(Debug, Clone)]
pub struct ProgressTracker {
    transfer_id: String,
    total_bytes: u64,
    started_at_ms: u64,
    last_bytes: u64,
}

impl ProgressTracker {
    pub fn new(transfer_id: impl Into<String>, total_bytes: u64, started_at_ms: u64) -> Self {
        Self {
            transfer_id: transfer_id.into(),
            total_bytes,
            started_at_ms,
            last_bytes: 0,
        }
    }

    pub fn update(&mut self, bytes_transferred: u64, now_ms: u64) -> ProgressSnapshot {
        let clamped = bytes_transferred.min(self.total_bytes);
        self.last_bytes = clamped;

        if self.total_bytes == 0 {
            return ProgressSnapshot {
                transfer_id: self.transfer_id.clone(),
                bytes_transferred: 0,
                total_bytes: 0,
                percentage: 100.0,
                speed_bps: 0.0,
                eta_seconds: Some(0.0),
            };
        }

        let percentage = ((clamped as f64 / self.total_bytes as f64) * 100.0).clamp(0.0, 100.0);
        let elapsed_ms = now_ms.saturating_sub(self.started_at_ms);
        let speed_bps = if elapsed_ms > 0 && clamped > 0 {
            clamped as f64 / (elapsed_ms as f64 / 1000.0)
        } else {
            0.0
        };

        let remaining = self.total_bytes.saturating_sub(clamped);
        let eta_seconds = if remaining == 0 {
            Some(0.0)
        } else if speed_bps > 0.0 {
            Some(remaining as f64 / speed_bps)
        } else {
            None
        };

        ProgressSnapshot {
            transfer_id: self.transfer_id.clone(),
            bytes_transferred: clamped,
            total_bytes: self.total_bytes,
            percentage,
            speed_bps,
            eta_seconds,
        }
    }

    pub fn last_bytes(&self) -> u64 {
        self.last_bytes
    }
}
