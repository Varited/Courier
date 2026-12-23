use std::collections::{HashMap, HashSet};

use async_trait::async_trait;
use courier_transfer::protocol::RtcSignalPayload;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

const PRESENCE_TTL_SECS: u64 = 120;
const SIGNAL_TTL_SECS: u64 = 300;

/// Queued WebRTC SDP/ICE signal awaiting delivery to a peer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueuedRtcSignal {
    pub transfer_id: String,
    pub from_user: String,
    pub payload: RtcSignalPayload,
}

/// Ephemeral presence and SDP/ICE signaling buffer (Upstash Redis in prod).
#[async_trait]
pub trait SignalingStore: Send + Sync {
    async fn set_online(&self, user_id: &str, online: bool) -> Result<(), String>;
    async fn is_online(&self, user_id: &str) -> Result<bool, String>;
    async fn push_rtc_signal(
        &self,
        transfer_id: &str,
        recipient_id: &str,
        from_user: &str,
        payload: &RtcSignalPayload,
    ) -> Result<(), String>;
    async fn drain_rtc_signals(
        &self,
        transfer_id: &str,
        recipient_id: &str,
    ) -> Result<Vec<QueuedRtcSignal>, String>;
    async fn delete_transfer_signals(&self, transfer_id: &str) -> Result<(), String>;
}

/// In-memory signaling store for unit/integration tests and local runs without Redis.
#[derive(Debug, Default)]
pub struct InMemorySignalingStore {
    online_users: RwLock<HashSet<String>>,
    signals: RwLock<HashMap<(String, String), Vec<QueuedRtcSignal>>>,
}

impl InMemorySignalingStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl SignalingStore for InMemorySignalingStore {
    async fn set_online(&self, user_id: &str, online: bool) -> Result<(), String> {
        let mut guard = self.online_users.write().await;
        if online {
            guard.insert(user_id.to_string());
        } else {
            guard.remove(user_id);
        }
        Ok(())
    }

    async fn is_online(&self, user_id: &str) -> Result<bool, String> {
        Ok(self.online_users.read().await.contains(user_id))
    }

    async fn push_rtc_signal(
        &self,
        transfer_id: &str,
        recipient_id: &str,
        from_user: &str,
        payload: &RtcSignalPayload,
    ) -> Result<(), String> {
        let mut guard = self.signals.write().await;
        guard
            .entry((transfer_id.to_string(), recipient_id.to_string()))
            .or_default()
            .push(QueuedRtcSignal {
                transfer_id: transfer_id.to_string(),
                from_user: from_user.to_string(),
                payload: payload.clone(),
            });
        Ok(())
    }

    async fn drain_rtc_signals(
        &self,
        transfer_id: &str,
        recipient_id: &str,
    ) -> Result<Vec<QueuedRtcSignal>, String> {
        let mut guard = self.signals.write().await;
        Ok(guard
            .remove(&(transfer_id.to_string(), recipient_id.to_string()))
            .unwrap_or_default())
    }

    async fn delete_transfer_signals(&self, transfer_id: &str) -> Result<(), String> {
        let mut guard = self.signals.write().await;
        guard.retain(|(tid, _), _| tid != transfer_id);
        Ok(())
    }
}

/// Upstash Redis-compatible signaling and presence store (`rediss://` TLS supported).
#[derive(Clone)]
pub struct RedisSignalingStore {
    conn: redis::aio::ConnectionManager,
}

impl RedisSignalingStore {
    pub async fn connect(redis_url: &str) -> Result<Self, String> {
        let client = redis::Client::open(redis_url).map_err(|e| e.to_string())?;
        let conn = client
            .get_connection_manager()
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self { conn })
    }

    fn presence_key(user_id: &str) -> String {
        format!("courier:presence:{user_id}")
    }

    fn signal_key(transfer_id: &str, recipient_id: &str) -> String {
        format!("courier:rtc:{transfer_id}:{recipient_id}")
    }

    fn signal_index_key(transfer_id: &str) -> String {
        format!("courier:rtc_keys:{transfer_id}")
    }
}

#[async_trait]
impl SignalingStore for RedisSignalingStore {
    async fn set_online(&self, user_id: &str, online: bool) -> Result<(), String> {
        let mut conn = self.conn.clone();
        let key = Self::presence_key(user_id);
        if online {
            redis::cmd("SET")
                .arg(&key)
                .arg("1")
                .arg("EX")
                .arg(PRESENCE_TTL_SECS)
                .query_async::<()>(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        } else {
            redis::cmd("DEL")
                .arg(&key)
                .query_async::<()>(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    async fn is_online(&self, user_id: &str) -> Result<bool, String> {
        let mut conn = self.conn.clone();
        let exists: i64 = redis::cmd("EXISTS")
            .arg(Self::presence_key(user_id))
            .query_async(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        Ok(exists > 0)
    }

    async fn push_rtc_signal(
        &self,
        transfer_id: &str,
        recipient_id: &str,
        from_user: &str,
        payload: &RtcSignalPayload,
    ) -> Result<(), String> {
        let mut conn = self.conn.clone();
        let sig_key = Self::signal_key(transfer_id, recipient_id);
        let idx_key = Self::signal_index_key(transfer_id);
        let entry = QueuedRtcSignal {
            transfer_id: transfer_id.to_string(),
            from_user: from_user.to_string(),
            payload: payload.clone(),
        };
        let encoded = serde_json::to_string(&entry).map_err(|e| e.to_string())?;

        redis::cmd("RPUSH")
            .arg(&sig_key)
            .arg(&encoded)
            .query_async::<()>(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        redis::cmd("EXPIRE")
            .arg(&sig_key)
            .arg(SIGNAL_TTL_SECS)
            .query_async::<()>(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        redis::cmd("SADD")
            .arg(&idx_key)
            .arg(&sig_key)
            .query_async::<()>(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        redis::cmd("EXPIRE")
            .arg(&idx_key)
            .arg(SIGNAL_TTL_SECS)
            .query_async::<()>(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn drain_rtc_signals(
        &self,
        transfer_id: &str,
        recipient_id: &str,
    ) -> Result<Vec<QueuedRtcSignal>, String> {
        let mut conn = self.conn.clone();
        let sig_key = Self::signal_key(transfer_id, recipient_id);
        let raw_items: Vec<String> = redis::cmd("LRANGE")
            .arg(&sig_key)
            .arg(0)
            .arg(-1)
            .query_async(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        if !raw_items.is_empty() {
            redis::cmd("DEL")
                .arg(&sig_key)
                .query_async::<()>(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        }

        let mut parsed = Vec::with_capacity(raw_items.len());
        for item in raw_items {
            let entry: QueuedRtcSignal =
                serde_json::from_str(&item).map_err(|e| e.to_string())?;
            parsed.push(entry);
        }
        Ok(parsed)
    }

    async fn delete_transfer_signals(&self, transfer_id: &str) -> Result<(), String> {
        let mut conn = self.conn.clone();
        let idx_key = Self::signal_index_key(transfer_id);
        let keys: Vec<String> = redis::cmd("SMEMBERS")
            .arg(&idx_key)
            .query_async(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        for key in keys {
            redis::cmd("DEL")
                .arg(&key)
                .query_async::<()>(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        }
        redis::cmd("DEL")
            .arg(&idx_key)
            .query_async::<()>(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
