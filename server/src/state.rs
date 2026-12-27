use std::{collections::HashMap, sync::Arc};

use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, RwLock};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UserLocation {
    pub lat: f64,
    pub lon: f64,
    #[serde(default)]
    pub label: String,
}

use crate::{
    ai::AiConfig,
    auth::{ConnectionPolicy, SessionAuth},
    email::{EmailSender, NoopEmailSender},
    ice::IceServerProvider,
    offline::Offline,
    store::{
        accounts::{AccountStore, InMemoryAccountStore, InMemorySessionStore, SessionStore},
        connections::{ConnectionStore, InMemoryConnectionStore},
        signaling::SignalingStore,
        transfers::TransferRepository,
    },
};

pub type WsSender = mpsc::UnboundedSender<String>;

/// Backend services bundled into [`AppState`]. Every field is shareable so
/// handlers, auth, and the connection policy all observe the same stores.
#[derive(Clone)]
pub struct Services {
    pub accounts: Arc<dyn AccountStore>,
    pub sessions: Arc<dyn SessionStore>,
    pub connection_store: Arc<dyn ConnectionStore>,
    pub email: Arc<dyn EmailSender>,
    pub dev_skip_email_verify: bool,
}

impl Default for Services {
    fn default() -> Self {
        Self {
            accounts: Arc::new(InMemoryAccountStore::new()),
            sessions: Arc::new(InMemorySessionStore::new()),
            connection_store: Arc::new(InMemoryConnectionStore::new()),
            email: Arc::new(NoopEmailSender),
            dev_skip_email_verify: false,
        }
    }
}

/// Shared runtime state injected into Axum REST and WebSocket handlers.
#[derive(Clone)]
pub struct AppState {
    pub auth: Arc<dyn SessionAuth>,
    pub connections: Arc<dyn ConnectionPolicy>,
    pub ice: Arc<dyn IceServerProvider>,
    pub signaling: Arc<dyn SignalingStore>,
    pub transfers: Arc<dyn TransferRepository>,
    pub services: Services,
    pub offline: Offline,
    pub hub: Arc<ConnectionHub>,
    pub locations: Arc<RwLock<HashMap<String, UserLocation>>>,
    pub ai: AiConfig,
}

impl AppState {
    /// Convenience constructor with default in-memory services (used by
    /// smoke tests and local dev bootstrapping).
    pub fn new(
        auth: Arc<dyn SessionAuth>,
        connections: Arc<dyn ConnectionPolicy>,
        ice: Arc<dyn IceServerProvider>,
        signaling: Arc<dyn SignalingStore>,
        transfers: Arc<dyn TransferRepository>,
    ) -> Self {
        Self::with_services(
            auth,
            connections,
            ice,
            signaling,
            transfers,
            Services::default(),
        )
    }

    /// Full constructor used by `main.rs` (Postgres/Redis-backed) and tests.
    pub fn with_services(
        auth: Arc<dyn SessionAuth>,
        connections: Arc<dyn ConnectionPolicy>,
        ice: Arc<dyn IceServerProvider>,
        signaling: Arc<dyn SignalingStore>,
        transfers: Arc<dyn TransferRepository>,
        services: Services,
    ) -> Self {
        Self {
            auth,
            connections,
            ice,
            signaling,
            transfers,
            services,
            offline: Offline::default(),
            hub: Arc::new(ConnectionHub::default()),
            locations: Arc::new(RwLock::new(HashMap::new())),
            ai: AiConfig::default(),
        }
    }

    /// Replaces the default, which has nowhere to keep files.
    pub fn with_offline(self, offline: Offline) -> Self {
        Self { offline, ..self }
    }

    /// Attaches optional OpenAI-compatible AI configuration (e.g. Hack Club AI).
    pub fn with_ai(self, ai: AiConfig) -> Self {
        Self { ai, ..self }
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
