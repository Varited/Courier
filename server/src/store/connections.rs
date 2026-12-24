use std::{collections::HashMap, time::{SystemTime, UNIX_EPOCH}};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tokio::sync::RwLock;

use crate::{
    auth::ConnectionPolicy,
    store::new_id,
};

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    Pending,
    Accepted,
    Declined,
}

impl ConnectionState {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Accepted => "accepted",
            Self::Declined => "declined",
        }
    }

    fn parse(raw: &str) -> Result<Self, ConnectionError> {
        match raw {
            "pending" => Ok(Self::Pending),
            "accepted" => Ok(Self::Accepted),
            "declined" => Ok(Self::Declined),
            other => Err(ConnectionError::Internal(format!("unknown connection state: {other}"))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectionRecord {
    pub id: String,
    pub requester_id: String,
    pub recipient_id: String,
    pub state: ConnectionState,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

/// Everything one user needs to render the Connections screen.
#[derive(Debug, Clone, Default, Serialize)]
pub struct UserConnections {
    pub accepted: Vec<ConnectionRecord>,
    pub incoming: Vec<ConnectionRecord>,
    pub outgoing: Vec<ConnectionRecord>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectionError {
    NotFound,
    Forbidden,
    AlreadyExists,
    SelfRequest,
    NotPending,
    Internal(String),
}

impl std::fmt::Display for ConnectionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => write!(f, "not found"),
            Self::Forbidden => write!(f, "forbidden"),
            Self::AlreadyExists => write!(f, "connection already exists"),
            Self::SelfRequest => write!(f, "cannot connect to yourself"),
            Self::NotPending => write!(f, "connection request is no longer pending"),
            Self::Internal(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for ConnectionError {}

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

#[async_trait]
pub trait ConnectionStore: Send + Sync {
    async fn create_request(&self, requester_id: &str, recipient_id: &str)
        -> Result<ConnectionRecord, ConnectionError>;
    async fn get(&self, connection_id: &str) -> Result<Option<ConnectionRecord>, ConnectionError>;
    async fn respond(&self, connection_id: &str, responder_id: &str, accept: bool)
        -> Result<ConnectionRecord, ConnectionError>;
    async fn remove(&self, connection_id: &str, user_id: &str) -> Result<bool, ConnectionError>;
    async fn list_for_user(&self, user_id: &str) -> Result<UserConnections, ConnectionError>;
    async fn find_between(&self, user_a: &str, user_b: &str)
        -> Result<Option<ConnectionRecord>, ConnectionError>;
    async fn are_connected(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError>;
    async fn block(&self, blocker_id: &str, blocked_id: &str) -> Result<(), ConnectionError>;
    async fn is_blocked(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError>;
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests + local dev fallback)
// ---------------------------------------------------------------------------

#[derive(Debug, Default)]
pub struct InMemoryConnectionStore {
    connections: RwLock<HashMap<String, ConnectionRecord>>,
    blocks: RwLock<std::collections::HashSet<(String, String)>>,
}

impl InMemoryConnectionStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl ConnectionStore for InMemoryConnectionStore {
    async fn create_request(
        &self,
        requester_id: &str,
        recipient_id: &str,
    ) -> Result<ConnectionRecord, ConnectionError> {
        if requester_id == recipient_id {
            return Err(ConnectionError::SelfRequest);
        }
        if self.is_blocked(requester_id, recipient_id).await? {
            return Err(ConnectionError::NotFound);
        }

        let mut connections = self.connections.write().await;
        let existing = connections
            .values()
            .find(|c| pair_matches(c, requester_id, recipient_id))
            .cloned();

        match existing {
            Some(conn) if conn.state == ConnectionState::Declined => {
                // A declined request may be replaced by a fresh one.
                connections.remove(&conn.id);
            }
            Some(_) => return Err(ConnectionError::AlreadyExists),
            None => {}
        }

        let now = unix_now_ms();
        let record = ConnectionRecord {
            id: new_id("con"),
            requester_id: requester_id.to_string(),
            recipient_id: recipient_id.to_string(),
            state: ConnectionState::Pending,
            created_at_ms: now,
            updated_at_ms: now,
        };
        connections.insert(record.id.clone(), record.clone());
        Ok(record)
    }

    async fn get(&self, connection_id: &str) -> Result<Option<ConnectionRecord>, ConnectionError> {
        Ok(self.connections.read().await.get(connection_id).cloned())
    }

    async fn respond(
        &self,
        connection_id: &str,
        responder_id: &str,
        accept: bool,
    ) -> Result<ConnectionRecord, ConnectionError> {
        let mut connections = self.connections.write().await;
        let record = connections
            .get_mut(connection_id)
            .ok_or(ConnectionError::NotFound)?;
        if record.recipient_id != responder_id {
            return Err(ConnectionError::Forbidden);
        }
        if record.state != ConnectionState::Pending {
            return Err(ConnectionError::NotPending);
        }
        record.state = if accept {
            ConnectionState::Accepted
        } else {
            ConnectionState::Declined
        };
        record.updated_at_ms = unix_now_ms();
        Ok(record.clone())
    }

    async fn remove(&self, connection_id: &str, user_id: &str) -> Result<bool, ConnectionError> {
        let mut connections = self.connections.write().await;
        match connections.get(connection_id) {
            Some(c) if c.requester_id == user_id || c.recipient_id == user_id => {
                connections.remove(connection_id);
                Ok(true)
            }
            Some(_) => Err(ConnectionError::Forbidden),
            None => Err(ConnectionError::NotFound),
        }
    }

    async fn list_for_user(&self, user_id: &str) -> Result<UserConnections, ConnectionError> {
        let connections = self.connections.read().await;
        let mut out = UserConnections::default();
        for c in connections.values() {
            if c.requester_id != user_id && c.recipient_id != user_id {
                continue;
            }
            match c.state {
                ConnectionState::Accepted => out.accepted.push(c.clone()),
                ConnectionState::Pending if c.recipient_id == user_id => out.incoming.push(c.clone()),
                ConnectionState::Pending => out.outgoing.push(c.clone()),
                ConnectionState::Declined => {}
            }
        }
        let sort = |v: &mut Vec<ConnectionRecord>| v.sort_by_key(|c| std::cmp::Reverse(c.updated_at_ms));
        sort(&mut out.accepted);
        sort(&mut out.incoming);
        sort(&mut out.outgoing);
        Ok(out)
    }

    async fn find_between(
        &self,
        user_a: &str,
        user_b: &str,
    ) -> Result<Option<ConnectionRecord>, ConnectionError> {
        Ok(self
            .connections
            .read()
            .await
            .values()
            .find(|c| pair_matches(c, user_a, user_b))
            .cloned())
    }

    async fn are_connected(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError> {
        Ok(self
            .find_between(user_a, user_b)
            .await?
            .map(|c| c.state == ConnectionState::Accepted)
            .unwrap_or(false))
    }

    async fn block(&self, blocker_id: &str, blocked_id: &str) -> Result<(), ConnectionError> {
        if blocker_id == blocked_id {
            return Err(ConnectionError::SelfRequest);
        }
        self.blocks
            .write()
            .await
            .insert((blocker_id.to_string(), blocked_id.to_string()));

        // Blocking dissolves any existing connection between the pair.
        let mut connections = self.connections.write().await;
        connections.retain(|_, c| !pair_matches(c, blocker_id, blocked_id));
        Ok(())
    }

    async fn is_blocked(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError> {
        let blocks = self.blocks.read().await;
        Ok(blocks.contains(&(user_a.to_string(), user_b.to_string()))
            || blocks.contains(&(user_b.to_string(), user_a.to_string())))
    }
}

fn pair_matches(c: &ConnectionRecord, a: &str, b: &str) -> bool {
    (c.requester_id == a && c.recipient_id == b) || (c.requester_id == b && c.recipient_id == a)
}

// ---------------------------------------------------------------------------
// Production policy: replaces `AllowAllConnections` in main.rs
// ---------------------------------------------------------------------------

/// Server-side permission check backed by the real connection/block store.
/// Only accepted, unblocked pairs may transfer — enforced on every WS
/// `transfer:request` and `rtc:signal` fan-out.
#[derive(Clone)]
pub struct StoreConnectionPolicy {
    store: std::sync::Arc<dyn ConnectionStore>,
}

impl StoreConnectionPolicy {
    pub fn new(store: std::sync::Arc<dyn ConnectionStore>) -> Self {
        Self { store }
    }
}

#[async_trait]
impl ConnectionPolicy for StoreConnectionPolicy {
    async fn can_transfer(&self, sender_id: &str, recipient_id: &str) -> Result<bool, String> {
        if sender_id == recipient_id {
            return Ok(false);
        }
        let blocked = self
            .store
            .is_blocked(sender_id, recipient_id)
            .await
            .map_err(|e| e.to_string())?;
        if blocked {
            return Ok(false);
        }
        self.store
            .are_connected(sender_id, recipient_id)
            .await
            .map_err(|e| e.to_string())
    }
}

// ---------------------------------------------------------------------------
// PostgreSQL implementation (Neon in production)
// ---------------------------------------------------------------------------

#[derive(Clone)]
pub struct PostgresConnectionStore {
    pool: PgPool,
}

impl PostgresConnectionStore {
    pub async fn connect(database_url: &str) -> Result<Self, String> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(database_url)
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self { pool })
    }

    pub async fn run_migrations(&self) -> Result<(), String> {
        let sql = include_str!("../../migrations/0002_accounts.sql");
        for statement in sql.split(';') {
            let trimmed = statement.trim();
            if trimmed.is_empty() {
                continue;
            }
            sqlx::query(trimmed)
                .execute(&self.pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

const CONN_COLS: &str = "id, requester_id, recipient_id, state, \
     (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
     (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms";

fn row_to_connection(row: &sqlx::postgres::PgRow) -> Result<ConnectionRecord, ConnectionError> {
    let state_str: String = row.try_get("state").map_err(|e| ConnectionError::Internal(e.to_string()))?;
    Ok(ConnectionRecord {
        id: row.try_get("id").map_err(|e| ConnectionError::Internal(e.to_string()))?,
        requester_id: row
            .try_get("requester_id")
            .map_err(|e| ConnectionError::Internal(e.to_string()))?,
        recipient_id: row
            .try_get("recipient_id")
            .map_err(|e| ConnectionError::Internal(e.to_string()))?,
        state: ConnectionState::parse(&state_str)?,
        created_at_ms: row
            .try_get::<i64, _>("created_at_ms")
            .map_err(|e| ConnectionError::Internal(e.to_string()))?
            .max(0) as u64,
        updated_at_ms: row
            .try_get::<i64, _>("updated_at_ms")
            .map_err(|e| ConnectionError::Internal(e.to_string()))?
            .max(0) as u64,
    })
}

#[async_trait]
impl ConnectionStore for PostgresConnectionStore {
    async fn create_request(
        &self,
        requester_id: &str,
        recipient_id: &str,
    ) -> Result<ConnectionRecord, ConnectionError> {
        if requester_id == recipient_id {
            return Err(ConnectionError::SelfRequest);
        }
        if self.is_blocked(requester_id, recipient_id).await? {
            return Err(ConnectionError::NotFound);
        }
        if self.find_between(requester_id, recipient_id).await?.is_some() {
            // Mirror in-memory semantics: a declined row may be replaced.
            let existing = self
                .find_between(requester_id, recipient_id)
                .await?
                .expect("checked above");
            if existing.state != ConnectionState::Declined {
                return Err(ConnectionError::AlreadyExists);
            }
            sqlx::query("DELETE FROM connections WHERE id = $1")
                .bind(&existing.id)
                .execute(&self.pool)
                .await
                .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        }

        let row = sqlx::query(
            "INSERT INTO connections (id, requester_id, recipient_id, state) \
             VALUES ($1, $2, $3, 'pending') RETURNING id, requester_id, recipient_id, state, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms",
        )
        .bind(new_id("con"))
        .bind(requester_id)
        .bind(recipient_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.is_unique_violation() => ConnectionError::AlreadyExists,
            _ => ConnectionError::Internal(e.to_string()),
        })?;

        row_to_connection(&row)
    }

    async fn get(&self, connection_id: &str) -> Result<Option<ConnectionRecord>, ConnectionError> {
        let row = sqlx::query(&format!("SELECT {CONN_COLS} FROM connections WHERE id = $1"))
            .bind(connection_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        row.as_ref().map(row_to_connection).transpose()
    }

    async fn respond(
        &self,
        connection_id: &str,
        responder_id: &str,
        accept: bool,
    ) -> Result<ConnectionRecord, ConnectionError> {
        let state = if accept { "accepted" } else { "declined" };
        let existing = self.get(connection_id).await?;
        let existing = existing.ok_or(ConnectionError::NotFound)?;
        if existing.recipient_id != responder_id {
            return Err(ConnectionError::Forbidden);
        }
        if existing.state != ConnectionState::Pending {
            return Err(ConnectionError::NotPending);
        }

        let row = sqlx::query(
            "UPDATE connections SET state = $2, updated_at = NOW() WHERE id = $1 AND state = 'pending' \
             RETURNING id, requester_id, recipient_id, state, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms",
        )
        .bind(connection_id)
        .bind(state)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?
        .ok_or(ConnectionError::NotPending)?;

        row_to_connection(&row)
    }

    async fn remove(&self, connection_id: &str, user_id: &str) -> Result<bool, ConnectionError> {
        let existing = self.get(connection_id).await?;
        let existing = existing.ok_or(ConnectionError::NotFound)?;
        if existing.requester_id != user_id && existing.recipient_id != user_id {
            return Err(ConnectionError::Forbidden);
        }
        sqlx::query("DELETE FROM connections WHERE id = $1")
            .bind(connection_id)
            .execute(&self.pool)
            .await
            .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        Ok(true)
    }

    async fn list_for_user(&self, user_id: &str) -> Result<UserConnections, ConnectionError> {
        let rows = sqlx::query(&format!(
            "SELECT {CONN_COLS} FROM connections \
             WHERE requester_id = $1 OR recipient_id = $1 ORDER BY updated_at DESC"
        ))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?;

        let mut out = UserConnections::default();
        for row in &rows {
            let c = row_to_connection(row)?;
            match c.state {
                ConnectionState::Accepted => out.accepted.push(c),
                ConnectionState::Pending if c.recipient_id == user_id => out.incoming.push(c),
                ConnectionState::Pending => out.outgoing.push(c),
                ConnectionState::Declined => {}
            }
        }
        Ok(out)
    }

    async fn find_between(
        &self,
        user_a: &str,
        user_b: &str,
    ) -> Result<Option<ConnectionRecord>, ConnectionError> {
        let row = sqlx::query(&format!(
            "SELECT {CONN_COLS} FROM connections \
             WHERE (requester_id = $1 AND recipient_id = $2) OR (requester_id = $2 AND recipient_id = $1) \
             LIMIT 1"
        ))
        .bind(user_a)
        .bind(user_b)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        row.as_ref().map(row_to_connection).transpose()
    }

    async fn are_connected(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError> {
        Ok(self
            .find_between(user_a, user_b)
            .await?
            .map(|c| c.state == ConnectionState::Accepted)
            .unwrap_or(false))
    }

    async fn block(&self, blocker_id: &str, blocked_id: &str) -> Result<(), ConnectionError> {
        if blocker_id == blocked_id {
            return Err(ConnectionError::SelfRequest);
        }
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        sqlx::query(
            "INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) \
             ON CONFLICT (blocker_id, blocked_id) DO NOTHING",
        )
        .bind(blocker_id)
        .bind(blocked_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        sqlx::query(
            "DELETE FROM connections \
             WHERE (requester_id = $1 AND recipient_id = $2) OR (requester_id = $2 AND recipient_id = $1)",
        )
        .bind(blocker_id)
        .bind(blocked_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        tx.commit()
            .await
            .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        Ok(())
    }

    async fn is_blocked(&self, user_a: &str, user_b: &str) -> Result<bool, ConnectionError> {
        let row = sqlx::query(
            "SELECT EXISTS ( \
               SELECT 1 FROM blocks \
               WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1) \
             ) AS blocked",
        )
        .bind(user_a)
        .bind(user_b)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| ConnectionError::Internal(e.to_string()))?;
        row.try_get::<bool, _>("blocked")
            .map_err(|e| ConnectionError::Internal(e.to_string()))
    }
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
