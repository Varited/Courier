use std::{collections::HashMap, sync::Arc};

use tokio::sync::{mpsc, RwLock};

use crate::{
    auth::{ConnectionPolicy, SessionAuth},
    ice::IceServerProvider,
    store::{signaling::SignalingStore, transfers::TransferRepository},
};

pub type WsSender = mpsc::UnboundedSender<String>;

/// Shared runtime state injected into Axum REST and WebSocket handlers.
#[derive(Clone)]
pub struct AppState {
    pub auth: Arc<dyn SessionAuth>,
    pub connections: Arc<dyn ConnectionPolicy>,
    pub ice: Arc<dyn IceServerProvider>,
    pub signaling: Arc<dyn SignalingStore>,
    pub transfers: Arc<dyn TransferRepository>,
    pub hub: Arc<ConnectionHub>,
}

impl AppState {
    pub fn new(
        auth: Arc<dyn SessionAuth>,
        connections: Arc<dyn ConnectionPolicy>,
        ice: Arc<dyn IceServerProvider>,
        signaling: Arc<dyn SignalingStore>,
        transfers: Arc<dyn TransferRepository>,
    ) -> Self {
        Self {
            auth,
            connections,
            ice,
            signaling,
            transfers,
            hub: Arc::new(ConnectionHub::default()),
        }
    }
}

/// In-process registry mapping user IDs to active WebSocket outbound channels.
#[derive(Debug, Default)]
pub struct ConnectionHub {
    clients: RwLock<HashMap<String, Vec<(u64, WsSender)>>>,
    next_id: std::sync::atomic::AtomicU64,
}

impl ConnectionHub {
    pub async fn register(&self, user_id: &str, tx: WsSender) -> u64 {
        let id = self
            .next_id
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut guard = self.clients.write().await;
        guard
            .entry(user_id.to_string())
            .or_default()
            .push((id, tx));
        id
    }

    /// Removes the given connection id and returns true if the user has no remaining sockets.
    pub async fn unregister(&self, user_id: &str, conn_id: u64) -> bool {
        let mut guard = self.clients.write().await;
        if let Some(entries) = guard.get_mut(user_id) {
            entries.retain(|(id, _)| *id != conn_id);
            if entries.is_empty() {
                guard.remove(user_id);
                return true;
            }
            return false;
        }
        true
    }

    /// Sends a serialized event frame to all active sockets of `user_id`.
    /// Returns true if at least one socket accepted the message.
    pub async fn send_to_user(&self, user_id: &str, payload: &str) -> bool {
        let guard = self.clients.read().await;
        let Some(entries) = guard.get(user_id) else {
            return false;
        };
        let mut delivered = false;
        for (_, tx) in entries {
            if tx.send(payload.to_string()).is_ok() {
                delivered = true;
            }
        }
        delivered
    }

    /// Broadcasts a serialized event frame to all currently connected users except `exclude_user`.
    pub async fn broadcast_except(&self, exclude_user: &str, payload: &str) {
        let guard = self.clients.read().await;
        for (user_id, entries) in guard.iter() {
            if user_id == exclude_user {
                continue;
            }
            for (_, tx) in entries {
                let _ = tx.send(payload.to_string());
            }
        }
    }
}
