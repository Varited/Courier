use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use courier_transfer::{protocol::TransferStatusEvent, TransferRoute, TransferState};
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tokio::sync::RwLock;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewTransferRecord {
    pub transfer_id: String,
    pub sender_id: String,
    pub recipient_id: String,
    pub file_name: String,
    pub file_size: u64,
    pub mime_type: Option<String>,
    pub route: TransferRoute,
    pub checksum_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferRecord {
    pub transfer_id: String,
    pub sender_id: String,
    pub recipient_id: String,
    pub file_name: String,
    pub file_size: u64,
    pub mime_type: Option<String>,
    pub route: TransferRoute,
    pub checksum_sha256: Option<String>,
    pub state: TransferState,
    pub bytes_transferred: u64,
    pub reason: Option<String>,
    pub error: Option<String>,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferAuditEvent {
    pub transfer_id: String,
    pub state: TransferState,
    pub bytes_transferred: u64,
    pub reason: Option<String>,
    pub error: Option<String>,
    pub created_at_ms: u64,
}

#[async_trait]
pub trait TransferRepository: Send + Sync {
    async fn create_transfer(&self, input: NewTransferRecord) -> Result<TransferRecord, String>;
    async fn record_status_event(&self, event: &TransferStatusEvent) -> Result<TransferRecord, String>;
    async fn get_transfer(&self, transfer_id: &str) -> Result<Option<TransferRecord>, String>;
    async fn list_for_user(&self, user_id: &str) -> Result<Vec<TransferRecord>, String>;
    async fn list_events(&self, transfer_id: &str) -> Result<Vec<TransferAuditEvent>, String>;
}

/// In-memory transfer repository used in unit/integration tests and local fallback mode.
#[derive(Debug, Default)]
pub struct InMemoryTransferRepository {
    transfers: RwLock<HashMap<String, TransferRecord>>,
    events: RwLock<HashMap<String, Vec<TransferAuditEvent>>>,
}

impl InMemoryTransferRepository {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl TransferRepository for InMemoryTransferRepository {
    async fn create_transfer(&self, input: NewTransferRecord) -> Result<TransferRecord, String> {
        let now = unix_now_ms();
        let record = TransferRecord {
            transfer_id: input.transfer_id.clone(),
            sender_id: input.sender_id,
            recipient_id: input.recipient_id,
            file_name: input.file_name,
            file_size: input.file_size,
            mime_type: input.mime_type,
            route: input.route,
            checksum_sha256: input.checksum_sha256,
            state: TransferState::Pending,
            bytes_transferred: 0,
            reason: None,
            error: None,
            created_at_ms: now,
            updated_at_ms: now,
        };

        self.transfers
            .write()
            .await
            .insert(record.transfer_id.clone(), record.clone());
        self.events
            .write()
            .await
            .entry(record.transfer_id.clone())
            .or_default()
            .push(TransferAuditEvent {
                transfer_id: record.transfer_id.clone(),
                state: TransferState::Pending,
                bytes_transferred: 0,
                reason: None,
                error: None,
                created_at_ms: now,
            });
        Ok(record)
    }

    async fn record_status_event(
        &self,
        event: &TransferStatusEvent,
    ) -> Result<TransferRecord, String> {
        let now = unix_now_ms();
        let mut transfers = self.transfers.write().await;
        let record = transfers
            .get_mut(&event.transfer_id)
            .ok_or_else(|| format!("transfer not found: {}", event.transfer_id))?;

        record.state = event.state;
        record.bytes_transferred = event.bytes_transferred;
        if event.reason.is_some() {
            record.reason = event.reason.clone();
        }
        if event.error.is_some() {
            record.error = event.error.clone();
        }
        if let Some(route) = event.route {
            record.route = route;
        }
        record.updated_at_ms = now;
        let updated = record.clone();
        drop(transfers);

        self.events
            .write()
            .await
            .entry(event.transfer_id.clone())
            .or_default()
            .push(TransferAuditEvent {
                transfer_id: event.transfer_id.clone(),
                state: event.state,
                bytes_transferred: event.bytes_transferred,
                reason: event.reason.clone(),
                error: event.error.clone(),
                created_at_ms: now,
            });

        Ok(updated)
    }

    async fn get_transfer(&self, transfer_id: &str) -> Result<Option<TransferRecord>, String> {
        Ok(self.transfers.read().await.get(transfer_id).cloned())
    }

    async fn list_for_user(&self, user_id: &str) -> Result<Vec<TransferRecord>, String> {
        let mut items: Vec<TransferRecord> = self
            .transfers
            .read()
            .await
            .values()
            .filter(|r| r.sender_id == user_id || r.recipient_id == user_id)
            .cloned()
            .collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at_ms));
        Ok(items)
    }

    async fn list_events(&self, transfer_id: &str) -> Result<Vec<TransferAuditEvent>, String> {
        Ok(self
            .events
            .read()
            .await
            .get(transfer_id)
            .cloned()
            .unwrap_or_default())
    }
}

/// Neon PostgreSQL transfer metadata and audit log repository.
#[derive(Clone)]
pub struct PostgresTransferRepository {
    pool: PgPool,
}

impl PostgresTransferRepository {
    pub async fn connect(database_url: &str) -> Result<Self, String> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(database_url)
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self { pool })
    }

    pub async fn run_migrations(&self) -> Result<(), String> {
        let sql = include_str!("../../migrations/0001_transfers.sql");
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

#[async_trait]
impl TransferRepository for PostgresTransferRepository {
    async fn create_transfer(&self, input: NewTransferRecord) -> Result<TransferRecord, String> {
        let route_str = route_to_str(input.route);
        let row = sqlx::query(
            "INSERT INTO transfers \
             (transfer_id, sender_id, recipient_id, file_name, file_size, mime_type, route, checksum_sha256, state, bytes_transferred) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', 0) \
             RETURNING transfer_id, sender_id, recipient_id, file_name, file_size, mime_type, route, checksum_sha256, state, bytes_transferred, reason, error, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms",
        )
        .bind(&input.transfer_id)
        .bind(&input.sender_id)
        .bind(&input.recipient_id)
        .bind(&input.file_name)
        .bind(input.file_size as i64)
        .bind(&input.mime_type)
        .bind(route_str)
        .bind(&input.checksum_sha256)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        sqlx::query(
            "INSERT INTO transfer_events (transfer_id, state, bytes_transferred) VALUES ($1, 'pending', 0)",
        )
        .bind(&input.transfer_id)
        .execute(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        row_to_transfer_record(&row)
    }

    async fn record_status_event(
        &self,
        event: &TransferStatusEvent,
    ) -> Result<TransferRecord, String> {
        let state_str = state_to_str(event.state);
        let row = sqlx::query(
            "UPDATE transfers SET \
             state = $2, \
             bytes_transferred = $3, \
             reason = COALESCE($4, reason), \
             error = COALESCE($5, error), \
             route = COALESCE($6, route), \
             updated_at = NOW() \
             WHERE transfer_id = $1 \
             RETURNING transfer_id, sender_id, recipient_id, file_name, file_size, mime_type, route, checksum_sha256, state, bytes_transferred, reason, error, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms",
        )
        .bind(&event.transfer_id)
        .bind(state_str)
        .bind(event.bytes_transferred as i64)
        .bind(&event.reason)
        .bind(&event.error)
        .bind(event.route.map(route_to_str))
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("transfer not found: {}", event.transfer_id))?;

        sqlx::query(
            "INSERT INTO transfer_events (transfer_id, state, bytes_transferred, reason, error) \
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(&event.transfer_id)
        .bind(state_str)
        .bind(event.bytes_transferred as i64)
        .bind(&event.reason)
        .bind(&event.error)
        .execute(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        row_to_transfer_record(&row)
    }

    async fn get_transfer(&self, transfer_id: &str) -> Result<Option<TransferRecord>, String> {
        let row = sqlx::query(
            "SELECT transfer_id, sender_id, recipient_id, file_name, file_size, mime_type, route, checksum_sha256, state, bytes_transferred, reason, error, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms \
             FROM transfers WHERE transfer_id = $1",
        )
        .bind(transfer_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        match row {
            Some(r) => Ok(Some(row_to_transfer_record(&r)?)),
            None => Ok(None),
        }
    }

    async fn list_for_user(&self, user_id: &str) -> Result<Vec<TransferRecord>, String> {
        let rows = sqlx::query(
            "SELECT transfer_id, sender_id, recipient_id, file_name, file_size, mime_type, route, checksum_sha256, state, bytes_transferred, reason, error, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_at_ms \
             FROM transfers WHERE sender_id = $1 OR recipient_id = $1 ORDER BY created_at DESC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        rows.iter().map(row_to_transfer_record).collect()
    }

    async fn list_events(&self, transfer_id: &str) -> Result<Vec<TransferAuditEvent>, String> {
        let rows = sqlx::query(
            "SELECT transfer_id, state, bytes_transferred, reason, error, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms \
             FROM transfer_events WHERE transfer_id = $1 ORDER BY id ASC",
        )
        .bind(transfer_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())?;

        let mut events = Vec::with_capacity(rows.len());
        for row in &rows {
            let state_str: String = row.try_get("state").map_err(|e| e.to_string())?;
            events.push(TransferAuditEvent {
                transfer_id: row.try_get("transfer_id").map_err(|e| e.to_string())?,
                state: str_to_state(&state_str)?,
                bytes_transferred: row
                    .try_get::<i64, _>("bytes_transferred")
                    .map_err(|e| e.to_string())?
                    .max(0) as u64,
                reason: row.try_get("reason").map_err(|e| e.to_string())?,
                error: row.try_get("error").map_err(|e| e.to_string())?,
                created_at_ms: row
                    .try_get::<i64, _>("created_at_ms")
                    .map_err(|e| e.to_string())?
                    .max(0) as u64,
            });
        }
        Ok(events)
    }
}

fn row_to_transfer_record(row: &sqlx::postgres::PgRow) -> Result<TransferRecord, String> {
    let route_str: String = row.try_get("route").map_err(|e| e.to_string())?;
    let state_str: String = row.try_get("state").map_err(|e| e.to_string())?;
    Ok(TransferRecord {
        transfer_id: row.try_get("transfer_id").map_err(|e| e.to_string())?,
        sender_id: row.try_get("sender_id").map_err(|e| e.to_string())?,
        recipient_id: row.try_get("recipient_id").map_err(|e| e.to_string())?,
        file_name: row.try_get("file_name").map_err(|e| e.to_string())?,
        file_size: row
            .try_get::<i64, _>("file_size")
            .map_err(|e| e.to_string())?
            .max(0) as u64,
        mime_type: row.try_get("mime_type").map_err(|e| e.to_string())?,
        route: str_to_route(&route_str)?,
        checksum_sha256: row.try_get("checksum_sha256").map_err(|e| e.to_string())?,
        state: str_to_state(&state_str)?,
        bytes_transferred: row
            .try_get::<i64, _>("bytes_transferred")
            .map_err(|e| e.to_string())?
            .max(0) as u64,
        reason: row.try_get("reason").map_err(|e| e.to_string())?,
        error: row.try_get("error").map_err(|e| e.to_string())?,
        created_at_ms: row
            .try_get::<i64, _>("created_at_ms")
            .map_err(|e| e.to_string())?
            .max(0) as u64,
        updated_at_ms: row
            .try_get::<i64, _>("updated_at_ms")
            .map_err(|e| e.to_string())?
            .max(0) as u64,
    })
}

fn route_to_str(route: TransferRoute) -> &'static str {
    match route {
        TransferRoute::Direct => "direct",
        TransferRoute::Relay => "relay",
        TransferRoute::Offline => "offline",
    }
}

fn str_to_route(raw: &str) -> Result<TransferRoute, String> {
    match raw {
        "direct" => Ok(TransferRoute::Direct),
        "relay" => Ok(TransferRoute::Relay),
        "offline" => Ok(TransferRoute::Offline),
        other => Err(format!("unknown transfer route: {other}")),
    }
}

fn state_to_str(state: TransferState) -> &'static str {
    match state {
        TransferState::Pending => "pending",
        TransferState::Accepted => "accepted",
        TransferState::Declined => "declined",
        TransferState::Transferring => "transferring",
        TransferState::Completed => "completed",
        TransferState::Cancelled => "cancelled",
        TransferState::Failed => "failed",
        TransferState::Expired => "expired",
    }
}

fn str_to_state(raw: &str) -> Result<TransferState, String> {
    match raw {
        "pending" => Ok(TransferState::Pending),
        "accepted" => Ok(TransferState::Accepted),
        "declined" => Ok(TransferState::Declined),
        "transferring" => Ok(TransferState::Transferring),
        "completed" => Ok(TransferState::Completed),
        "cancelled" => Ok(TransferState::Cancelled),
        "failed" => Ok(TransferState::Failed),
        "expired" => Ok(TransferState::Expired),
        other => Err(format!("unknown transfer state: {other}")),
    }
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
