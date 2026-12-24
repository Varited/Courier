use std::{collections::HashMap, time::{SystemTime, UNIX_EPOCH}};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tokio::sync::RwLock;

use crate::store::new_id;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserRecord {
    pub id: String,
    pub email: String,
    pub username: String,
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub email_verified: bool,
    #[serde(skip_serializing)]
    pub verification_token: Option<String>,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceRecord {
    pub id: String,
    pub user_id: String,
    pub device_name: String,
    pub created_at_ms: u64,
    pub last_seen_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRecord {
    pub token_hash: String,
    pub user_id: String,
    pub device_id: String,
    pub expires_at_ms: u64,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountError {
    DuplicateEmail,
    DuplicateUsername,
    NotFound,
    InvalidToken,
    Internal(String),
}

impl std::fmt::Display for AccountError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::DuplicateEmail => write!(f, "email already registered"),
            Self::DuplicateUsername => write!(f, "username already taken"),
            Self::NotFound => write!(f, "not found"),
            Self::InvalidToken => write!(f, "invalid verification token"),
            Self::Internal(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for AccountError {}

// ---------------------------------------------------------------------------
// Traits
// ---------------------------------------------------------------------------

#[async_trait]
pub trait AccountStore: Send + Sync {
    async fn create_user(
        &self,
        email: &str,
        username: &str,
        password_hash: &str,
        email_verified: bool,
        verification_token: Option<&str>,
    ) -> Result<UserRecord, AccountError>;

    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, AccountError>;
    async fn find_user_by_username(&self, username: &str) -> Result<Option<UserRecord>, AccountError>;
    async fn find_user_by_id(&self, user_id: &str) -> Result<Option<UserRecord>, AccountError>;
    async fn verify_email(&self, email: &str, token: &str) -> Result<UserRecord, AccountError>;

    async fn create_device(&self, user_id: &str, device_name: &str) -> Result<DeviceRecord, AccountError>;
    async fn list_devices(&self, user_id: &str) -> Result<Vec<DeviceRecord>, AccountError>;
    /// Returns `true` when a device owned by `user_id` was deleted.
    async fn revoke_device(&self, user_id: &str, device_id: &str) -> Result<bool, AccountError>;
}

#[async_trait]
pub trait SessionStore: Send + Sync {
    async fn create_session(
        &self,
        token_hash: &str,
        user_id: &str,
        device_id: &str,
        expires_at_ms: u64,
    ) -> Result<(), AccountError>;
    async fn get_session(&self, token_hash: &str) -> Result<Option<SessionRecord>, AccountError>;
    async fn delete_session(&self, token_hash: &str) -> Result<bool, AccountError>;
    async fn delete_sessions_for_device(&self, device_id: &str) -> Result<u64, AccountError>;
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests + local dev fallback)
// ---------------------------------------------------------------------------

#[derive(Debug, Default)]
pub struct InMemoryAccountStore {
    users: RwLock<HashMap<String, UserRecord>>,
    devices: RwLock<HashMap<String, DeviceRecord>>,
}

impl InMemoryAccountStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl AccountStore for InMemoryAccountStore {
    async fn create_user(
        &self,
        email: &str,
        username: &str,
        password_hash: &str,
        email_verified: bool,
        verification_token: Option<&str>,
    ) -> Result<UserRecord, AccountError> {
        let mut users = self.users.write().await;
        if users.values().any(|u| u.email == email) {
            return Err(AccountError::DuplicateEmail);
        }
        if users.values().any(|u| u.username == username) {
            return Err(AccountError::DuplicateUsername);
        }

        let record = UserRecord {
            id: new_id("usr"),
            email: email.to_string(),
            username: username.to_string(),
            password_hash: password_hash.to_string(),
            email_verified,
            verification_token: verification_token.map(str::to_string),
            created_at_ms: unix_now_ms(),
        };
        users.insert(record.id.clone(), record.clone());
        Ok(record)
    }

    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, AccountError> {
        Ok(self
            .users
            .read()
            .await
            .values()
            .find(|u| u.email == email)
            .cloned())
    }

    async fn find_user_by_username(&self, username: &str) -> Result<Option<UserRecord>, AccountError> {
        Ok(self
            .users
            .read()
            .await
            .values()
            .find(|u| u.username == username)
            .cloned())
    }

    async fn find_user_by_id(&self, user_id: &str) -> Result<Option<UserRecord>, AccountError> {
        Ok(self.users.read().await.get(user_id).cloned())
    }

    async fn verify_email(&self, email: &str, token: &str) -> Result<UserRecord, AccountError> {
        let mut users = self.users.write().await;
        let user = users
            .values_mut()
            .find(|u| u.email == email)
            .ok_or(AccountError::InvalidToken)?;
        if user.email_verified {
            return Ok(user.clone());
        }
        if user.verification_token.as_deref() != Some(token) {
            return Err(AccountError::InvalidToken);
        }
        user.email_verified = true;
        user.verification_token = None;
        Ok(user.clone())
    }

    async fn create_device(&self, user_id: &str, device_name: &str) -> Result<DeviceRecord, AccountError> {
        let mut devices = self.devices.write().await;
        if let Some(existing) = devices
            .values_mut()
            .find(|d| d.user_id == user_id && d.device_name == device_name)
        {
            existing.last_seen_at_ms = unix_now_ms();
            return Ok(existing.clone());
        }
        let record = DeviceRecord {
            id: new_id("dev"),
            user_id: user_id.to_string(),
            device_name: device_name.to_string(),
            created_at_ms: unix_now_ms(),
            last_seen_at_ms: unix_now_ms(),
        };
        devices.insert(record.id.clone(), record.clone());
        Ok(record)
    }

    async fn list_devices(&self, user_id: &str) -> Result<Vec<DeviceRecord>, AccountError> {
        let mut items: Vec<DeviceRecord> = self
            .devices
            .read()
            .await
            .values()
            .filter(|d| d.user_id == user_id)
            .cloned()
            .collect();
        items.sort_by_key(|d| d.created_at_ms);
        Ok(items)
    }

    async fn revoke_device(&self, user_id: &str, device_id: &str) -> Result<bool, AccountError> {
        let mut devices = self.devices.write().await;
        match devices.get(device_id) {
            Some(d) if d.user_id == user_id => {
                devices.remove(device_id);
                Ok(true)
            }
            _ => Ok(false),
        }
    }
}

#[derive(Debug, Default)]
pub struct InMemorySessionStore {
    sessions: RwLock<HashMap<String, SessionRecord>>,
}

impl InMemorySessionStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl SessionStore for InMemorySessionStore {
    async fn create_session(
        &self,
        token_hash: &str,
        user_id: &str,
        device_id: &str,
        expires_at_ms: u64,
    ) -> Result<(), AccountError> {
        self.sessions.write().await.insert(
            token_hash.to_string(),
            SessionRecord {
                token_hash: token_hash.to_string(),
                user_id: user_id.to_string(),
                device_id: device_id.to_string(),
                expires_at_ms,
            },
        );
        Ok(())
    }

    async fn get_session(&self, token_hash: &str) -> Result<Option<SessionRecord>, AccountError> {
        Ok(self.sessions.read().await.get(token_hash).cloned())
    }

    async fn delete_session(&self, token_hash: &str) -> Result<bool, AccountError> {
        Ok(self.sessions.write().await.remove(token_hash).is_some())
    }

    async fn delete_sessions_for_device(&self, device_id: &str) -> Result<u64, AccountError> {
        let mut sessions = self.sessions.write().await;
        let before = sessions.len();
        sessions.retain(|_, s| s.device_id != device_id);
        Ok((before - sessions.len()) as u64)
    }
}

// ---------------------------------------------------------------------------
// PostgreSQL implementation (Neon in production)
// ---------------------------------------------------------------------------

#[derive(Clone)]
pub struct PostgresAccountStore {
    pool: PgPool,
}

impl PostgresAccountStore {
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

    pub fn shared_pool(&self) -> PgPool {
        self.pool.clone()
    }
}

fn map_db_err(err: sqlx::Error) -> AccountError {
    match &err {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            let msg = db.message().to_lowercase();
            if msg.contains("username") {
                AccountError::DuplicateUsername
            } else {
                AccountError::DuplicateEmail
            }
        }
        _ => AccountError::Internal(err.to_string()),
    }
}

fn row_to_user(row: &sqlx::postgres::PgRow) -> Result<UserRecord, AccountError> {
    Ok(UserRecord {
        id: row.try_get("id").map_err(|e| AccountError::Internal(e.to_string()))?,
        email: row.try_get("email").map_err(|e| AccountError::Internal(e.to_string()))?,
        username: row.try_get("username").map_err(|e| AccountError::Internal(e.to_string()))?,
        password_hash: row
            .try_get("password_hash")
            .map_err(|e| AccountError::Internal(e.to_string()))?,
        email_verified: row
            .try_get("email_verified")
            .map_err(|e| AccountError::Internal(e.to_string()))?,
        verification_token: row
            .try_get("verification_token")
            .map_err(|e| AccountError::Internal(e.to_string()))?,
        created_at_ms: row
            .try_get::<i64, _>("created_at_ms")
            .map_err(|e| AccountError::Internal(e.to_string()))?
            .max(0) as u64,
    })
}

const USER_COLS: &str = "id, email, username, password_hash, email_verified, verification_token, \
     (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms";

#[async_trait]
impl AccountStore for PostgresAccountStore {
    async fn create_user(
        &self,
        email: &str,
        username: &str,
        password_hash: &str,
        email_verified: bool,
        verification_token: Option<&str>,
    ) -> Result<UserRecord, AccountError> {
        let row = sqlx::query(
            "INSERT INTO users (id, email, username, password_hash, email_verified, verification_token) \
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, username, password_hash, email_verified, \
             verification_token, (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms",
        )
        .bind(new_id("usr"))
        .bind(email)
        .bind(username)
        .bind(password_hash)
        .bind(email_verified)
        .bind(verification_token)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;

        row_to_user(&row)
    }

    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, AccountError> {
        let row = sqlx::query(&format!("SELECT {USER_COLS} FROM users WHERE email = $1"))
            .bind(email)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        row.as_ref().map(row_to_user).transpose()
    }

    async fn find_user_by_username(&self, username: &str) -> Result<Option<UserRecord>, AccountError> {
        let row = sqlx::query(&format!("SELECT {USER_COLS} FROM users WHERE username = $1"))
            .bind(username)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        row.as_ref().map(row_to_user).transpose()
    }

    async fn find_user_by_id(&self, user_id: &str) -> Result<Option<UserRecord>, AccountError> {
        let row = sqlx::query(&format!("SELECT {USER_COLS} FROM users WHERE id = $1"))
            .bind(user_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        row.as_ref().map(row_to_user).transpose()
    }

    async fn verify_email(&self, email: &str, token: &str) -> Result<UserRecord, AccountError> {
        let row = sqlx::query(
            "UPDATE users SET email_verified = TRUE, verification_token = NULL \
             WHERE email = $1 AND (email_verified = TRUE OR verification_token = $2) \
             RETURNING id, email, username, password_hash, email_verified, verification_token, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms",
        )
        .bind(email)
        .bind(token)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| AccountError::Internal(e.to_string()))?
        .ok_or(AccountError::InvalidToken)?;
        row_to_user(&row)
    }

    async fn create_device(&self, user_id: &str, device_name: &str) -> Result<DeviceRecord, AccountError> {
        let row = sqlx::query(
            "INSERT INTO devices (id, user_id, device_name) VALUES ($1, $2, $3) \
             ON CONFLICT (user_id, device_name) DO UPDATE SET last_seen_at = NOW() \
             RETURNING id, user_id, device_name, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM last_seen_at) * 1000)::BIGINT AS last_seen_at_ms",
        )
        .bind(new_id("dev"))
        .bind(user_id)
        .bind(device_name)
        .fetch_one(&self.pool)
        .await
        .map_err(map_db_err)?;

        Ok(DeviceRecord {
            id: row.try_get("id").map_err(|e| AccountError::Internal(e.to_string()))?,
            user_id: row.try_get("user_id").map_err(|e| AccountError::Internal(e.to_string()))?,
            device_name: row
                .try_get("device_name")
                .map_err(|e| AccountError::Internal(e.to_string()))?,
            created_at_ms: row
                .try_get::<i64, _>("created_at_ms")
                .map_err(|e| AccountError::Internal(e.to_string()))?
                .max(0) as u64,
            last_seen_at_ms: row
                .try_get::<i64, _>("last_seen_at_ms")
                .map_err(|e| AccountError::Internal(e.to_string()))?
                .max(0) as u64,
        })
    }

    async fn list_devices(&self, user_id: &str) -> Result<Vec<DeviceRecord>, AccountError> {
        let rows = sqlx::query(
            "SELECT id, user_id, device_name, \
             (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms, \
             (EXTRACT(EPOCH FROM last_seen_at) * 1000)::BIGINT AS last_seen_at_ms \
             FROM devices WHERE user_id = $1 ORDER BY created_at ASC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AccountError::Internal(e.to_string()))?;

        rows.iter()
            .map(|row| {
                Ok(DeviceRecord {
                    id: row.try_get("id").map_err(|e| AccountError::Internal(e.to_string()))?,
                    user_id: row.try_get("user_id").map_err(|e| AccountError::Internal(e.to_string()))?,
                    device_name: row
                        .try_get("device_name")
                        .map_err(|e| AccountError::Internal(e.to_string()))?,
                    created_at_ms: row
                        .try_get::<i64, _>("created_at_ms")
                        .map_err(|e| AccountError::Internal(e.to_string()))?
                        .max(0) as u64,
                    last_seen_at_ms: row
                        .try_get::<i64, _>("last_seen_at_ms")
                        .map_err(|e| AccountError::Internal(e.to_string()))?
                        .max(0) as u64,
                })
            })
            .collect()
    }

    async fn revoke_device(&self, user_id: &str, device_id: &str) -> Result<bool, AccountError> {
        let result = sqlx::query("DELETE FROM devices WHERE id = $1 AND user_id = $2")
            .bind(device_id)
            .bind(user_id)
            .execute(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        Ok(result.rows_affected() > 0)
    }
}

#[async_trait]
impl SessionStore for PostgresAccountStore {
    async fn create_session(
        &self,
        token_hash: &str,
        user_id: &str,
        device_id: &str,
        expires_at_ms: u64,
    ) -> Result<(), AccountError> {
        sqlx::query(
            "INSERT INTO sessions (token_hash, user_id, device_id, expires_at_ms) \
             VALUES ($1, $2, $3, $4) \
             ON CONFLICT (token_hash) DO UPDATE SET expires_at_ms = EXCLUDED.expires_at_ms",
        )
        .bind(token_hash)
        .bind(user_id)
        .bind(device_id)
        .bind(expires_at_ms as i64)
        .execute(&self.pool)
        .await
        .map_err(|e| AccountError::Internal(e.to_string()))?;
        Ok(())
    }

    async fn get_session(&self, token_hash: &str) -> Result<Option<SessionRecord>, AccountError> {
        let row = sqlx::query(
            "SELECT token_hash, user_id, device_id, expires_at_ms FROM sessions WHERE token_hash = $1",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| AccountError::Internal(e.to_string()))?;

        Ok(row.map(|row| SessionRecord {
            token_hash: row.try_get("token_hash").unwrap_or_default(),
            user_id: row.try_get("user_id").unwrap_or_default(),
            device_id: row.try_get("device_id").unwrap_or_default(),
            expires_at_ms: row.try_get::<i64, _>("expires_at_ms").unwrap_or(0).max(0) as u64,
        }))
    }

    async fn delete_session(&self, token_hash: &str) -> Result<bool, AccountError> {
        let result = sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
            .bind(token_hash)
            .execute(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        Ok(result.rows_affected() > 0)
    }

    async fn delete_sessions_for_device(&self, device_id: &str) -> Result<u64, AccountError> {
        let result = sqlx::query("DELETE FROM sessions WHERE device_id = $1")
            .bind(device_id)
            .execute(&self.pool)
            .await
            .map_err(|e| AccountError::Internal(e.to_string()))?;
        Ok(result.rows_affected())
    }
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
