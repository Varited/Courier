use std::collections::HashMap;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tokio::sync::RwLock;

/// More devices than anyone uses. The ones heard from longest ago give way.
pub const MAX_DEVICE_KEYS: usize = 10;

/// The public half of one device's key pair.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DeviceKey {
    pub key_id: String,
    pub public_key: String,
}

/// A file's key, encrypted so that only one device can open it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SealedKey {
    pub key_id: String,
    pub ephemeral_key: String,
    pub wrapped_key: String,
}

/// A sealed file in storage. Its name and state are in the transfer record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OfflineFile {
    pub transfer_id: String,
    pub recipient_id: String,
    pub object_key: String,
    pub sealed_size: u64,
    pub sealed_keys: Vec<SealedKey>,
    /// The upload is finished and checked.
    pub ready: bool,
    /// When the sweeper should look at it: soon for an unfinished upload or a
    /// deletion that failed, otherwise when it expires.
    pub sweep_at_ms: u64,
    pub expires_at_ms: u64,
}

#[async_trait]
pub trait OfflineStore: Send + Sync {
    async fn put_device_key(
        &self,
        user_id: &str,
        device_id: &str,
        key: DeviceKey,
    ) -> Result<(), String>;
    async fn device_keys(&self, user_id: &str) -> Result<Vec<DeviceKey>, String>;
    async fn remove_device_keys(&self, user_id: &str, device_id: &str) -> Result<(), String>;

    async fn add_file(&self, file: OfflineFile) -> Result<(), String>;
    async fn get_file(&self, transfer_id: &str) -> Result<Option<OfflineFile>, String>;
    /// The upload arrived: keep the file until it expires.
    async fn mark_ready(&self, transfer_id: &str) -> Result<(), String>;
    async fn sweep_again_at(&self, transfer_id: &str, at_ms: u64) -> Result<(), String>;
    async fn remove_file(&self, transfer_id: &str) -> Result<(), String>;
    async fn ready_for(&self, recipient_id: &str) -> Result<Vec<OfflineFile>, String>;
    async fn due_for_sweep(&self, now_ms: u64) -> Result<Vec<OfflineFile>, String>;
}

/// In-memory store for tests and local runs without Postgres.
#[derive(Debug, Default)]
pub struct InMemoryOfflineStore {
    /// Per user, oldest first: the device and its key.
    keys: RwLock<HashMap<String, Vec<(String, DeviceKey)>>>,
    files: RwLock<HashMap<String, OfflineFile>>,
}

impl InMemoryOfflineStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl OfflineStore for InMemoryOfflineStore {
    async fn put_device_key(
        &self,
        user_id: &str,
        device_id: &str,
        key: DeviceKey,
    ) -> Result<(), String> {
        let mut guard = self.keys.write().await;
        let keys = guard.entry(user_id.to_string()).or_default();
        keys.retain(|(_, known)| known.key_id != key.key_id);
        keys.push((device_id.to_string(), key));
        let extra = keys.len().saturating_sub(MAX_DEVICE_KEYS);
        keys.drain(..extra);
        Ok(())
    }

    async fn device_keys(&self, user_id: &str) -> Result<Vec<DeviceKey>, String> {
        let guard = self.keys.read().await;
        Ok(guard
            .get(user_id)
            .map(|keys| keys.iter().rev().map(|(_, key)| key.clone()).collect())
            .unwrap_or_default())
    }

    async fn remove_device_keys(&self, user_id: &str, device_id: &str) -> Result<(), String> {
        if let Some(keys) = self.keys.write().await.get_mut(user_id) {
            keys.retain(|(device, _)| device != device_id);
        }
        Ok(())
    }

    async fn add_file(&self, file: OfflineFile) -> Result<(), String> {
        self.files
            .write()
            .await
            .insert(file.transfer_id.clone(), file);
        Ok(())
    }

    async fn get_file(&self, transfer_id: &str) -> Result<Option<OfflineFile>, String> {
        Ok(self.files.read().await.get(transfer_id).cloned())
    }

    async fn mark_ready(&self, transfer_id: &str) -> Result<(), String> {
        if let Some(file) = self.files.write().await.get_mut(transfer_id) {
            file.ready = true;
            file.sweep_at_ms = file.expires_at_ms;
        }
        Ok(())
    }

    async fn sweep_again_at(&self, transfer_id: &str, at_ms: u64) -> Result<(), String> {
        if let Some(file) = self.files.write().await.get_mut(transfer_id) {
            file.sweep_at_ms = at_ms;
        }
        Ok(())
    }

    async fn remove_file(&self, transfer_id: &str) -> Result<(), String> {
        self.files.write().await.remove(transfer_id);
        Ok(())
    }

    async fn ready_for(&self, recipient_id: &str) -> Result<Vec<OfflineFile>, String> {
        let mut files: Vec<_> = self
            .files
            .read()
            .await
            .values()
            .filter(|file| file.ready && file.recipient_id == recipient_id)
            .cloned()
            .collect();
        files.sort_by_key(|file| file.expires_at_ms);
        Ok(files)
    }

    async fn due_for_sweep(&self, now_ms: u64) -> Result<Vec<OfflineFile>, String> {
        Ok(self
            .files
            .read()
            .await
            .values()
            .filter(|file| file.sweep_at_ms <= now_ms)
            .cloned()
            .collect())
    }
}

/// Neon PostgreSQL store.
#[derive(Clone)]
pub struct PostgresOfflineStore {
    pool: PgPool,
}

const FILE_COLUMNS: &str = "transfer_id, recipient_id, object_key, sealed_size, sealed_keys, ready, \
     (EXTRACT(EPOCH FROM sweep_at) * 1000)::BIGINT AS sweep_at_ms, \
     (EXTRACT(EPOCH FROM expires_at) * 1000)::BIGINT AS expires_at_ms";

impl PostgresOfflineStore {
    pub async fn connect(database_url: &str) -> Result<Self, String> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(database_url)
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self { pool })
    }

    /// Needs the `transfers` table, so that store migrates first.
    pub async fn run_migrations(&self) -> Result<(), String> {
        for statement in include_str!("../../migrations/0003_offline.sql").split(';') {
            if statement.trim().is_empty() {
                continue;
            }
            sqlx::query(statement.trim())
                .execute(&self.pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[async_trait]
impl OfflineStore for PostgresOfflineStore {
    async fn put_device_key(
        &self,
        user_id: &str,
        device_id: &str,
        key: DeviceKey,
    ) -> Result<(), String> {
        sqlx::query(
            "INSERT INTO device_keys (user_id, key_id, device_id, public_key, updated_at) \
             VALUES ($1, $2, $3, $4, clock_timestamp()) \
             ON CONFLICT (user_id, key_id) \
             DO UPDATE SET device_id = $3, updated_at = clock_timestamp()",
        )
        .bind(user_id)
        .bind(&key.key_id)
        .bind(device_id)
        .bind(&key.public_key)
        .execute(&self.pool)
        .await
        .map_err(|e| e.to_string())?;
        sqlx::query(
            "DELETE FROM device_keys WHERE user_id = $1 AND key_id NOT IN \
             (SELECT key_id FROM device_keys WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2)",
        )
        .bind(user_id)
        .bind(MAX_DEVICE_KEYS as i64)
        .execute(&self.pool)
        .await
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn device_keys(&self, user_id: &str) -> Result<Vec<DeviceKey>, String> {
        let rows = sqlx::query(
            "SELECT key_id, public_key FROM device_keys WHERE user_id = $1 ORDER BY updated_at DESC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())?;
        rows.iter()
            .map(|row| {
                Ok(DeviceKey {
                    key_id: row.try_get("key_id").map_err(|e| e.to_string())?,
                    public_key: row.try_get("public_key").map_err(|e| e.to_string())?,
                })
            })
            .collect()
    }

    async fn remove_device_keys(&self, user_id: &str, device_id: &str) -> Result<(), String> {
        sqlx::query("DELETE FROM device_keys WHERE user_id = $1 AND device_id = $2")
            .bind(user_id)
            .bind(device_id)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    async fn add_file(&self, file: OfflineFile) -> Result<(), String> {
        let sealed_keys = serde_json::to_string(&file.sealed_keys).map_err(|e| e.to_string())?;
        sqlx::query(
            "INSERT INTO offline_files \
             (transfer_id, recipient_id, object_key, sealed_size, sealed_keys, ready, sweep_at, expires_at) \
             VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7::FLOAT8 / 1000), to_timestamp($8::FLOAT8 / 1000))",
        )
        .bind(&file.transfer_id)
        .bind(&file.recipient_id)
        .bind(&file.object_key)
        .bind(file.sealed_size as i64)
        .bind(sealed_keys)
        .bind(file.ready)
        .bind(file.sweep_at_ms as i64)
        .bind(file.expires_at_ms as i64)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn get_file(&self, transfer_id: &str) -> Result<Option<OfflineFile>, String> {
        sqlx::query(&format!(
            "SELECT {FILE_COLUMNS} FROM offline_files WHERE transfer_id = $1"
        ))
        .bind(transfer_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())?
        .as_ref()
        .map(row_to_file)
        .transpose()
    }

    async fn mark_ready(&self, transfer_id: &str) -> Result<(), String> {
        sqlx::query(
            "UPDATE offline_files SET ready = TRUE, sweep_at = expires_at WHERE transfer_id = $1",
        )
        .bind(transfer_id)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn sweep_again_at(&self, transfer_id: &str, at_ms: u64) -> Result<(), String> {
        sqlx::query(
            "UPDATE offline_files SET sweep_at = to_timestamp($2::FLOAT8 / 1000) WHERE transfer_id = $1",
        )
        .bind(transfer_id)
        .bind(at_ms as i64)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn remove_file(&self, transfer_id: &str) -> Result<(), String> {
        sqlx::query("DELETE FROM offline_files WHERE transfer_id = $1")
            .bind(transfer_id)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    async fn ready_for(&self, recipient_id: &str) -> Result<Vec<OfflineFile>, String> {
        sqlx::query(&format!(
            "SELECT {FILE_COLUMNS} FROM offline_files \
             WHERE recipient_id = $1 AND ready ORDER BY expires_at"
        ))
        .bind(recipient_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .map(row_to_file)
        .collect()
    }

    async fn due_for_sweep(&self, now_ms: u64) -> Result<Vec<OfflineFile>, String> {
        sqlx::query(&format!(
            "SELECT {FILE_COLUMNS} FROM offline_files \
             WHERE sweep_at <= to_timestamp($1::FLOAT8 / 1000) ORDER BY sweep_at LIMIT 500"
        ))
        .bind(now_ms as i64)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .map(row_to_file)
        .collect()
    }
}

fn row_to_file(row: &sqlx::postgres::PgRow) -> Result<OfflineFile, String> {
    let number = |name: &str| -> Result<u64, String> {
        row.try_get::<i64, _>(name)
            .map(|value| value.max(0) as u64)
            .map_err(|e| e.to_string())
    };
    let sealed_keys: String = row.try_get("sealed_keys").map_err(|e| e.to_string())?;
    Ok(OfflineFile {
        transfer_id: row.try_get("transfer_id").map_err(|e| e.to_string())?,
        recipient_id: row.try_get("recipient_id").map_err(|e| e.to_string())?,
        object_key: row.try_get("object_key").map_err(|e| e.to_string())?,
        sealed_size: number("sealed_size")?,
        sealed_keys: serde_json::from_str(&sealed_keys).map_err(|e| e.to_string())?,
        ready: row.try_get("ready").map_err(|e| e.to_string())?,
        sweep_at_ms: number("sweep_at_ms")?,
        expires_at_ms: number("expires_at_ms")?,
    })
}
