use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use axum::http::{header, HeaderMap};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// Claims extracted from a verified HS256 JWT.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JwtClaims {
    pub sub: String,
    pub exp: u64,
    pub iat: u64,
    /// Unique per minted token. Without it, two sessions issued for the same
    /// user in the same second are byte-identical JWTs and collide into one
    /// session row, breaking per-device revocation. Tokens minted before this
    /// field existed verify fine (defaulted).
    #[serde(default)]
    pub jti: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    MissingToken,
    InvalidToken,
    ExpiredToken,
}

impl std::fmt::Display for AuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::MissingToken => write!(f, "missing bearer token"),
            Self::InvalidToken => write!(f, "invalid token"),
            Self::ExpiredToken => write!(f, "token expired"),
        }
    }
}

impl std::error::Error for AuthError {}

/// Session lifetime for issued JWTs and server-side sessions: 7 days.
pub const SESSION_TTL_SECS: u64 = 7 * 24 * 60 * 60;

/// Verifies bearer or WebSocket query tokens into authenticated user IDs.
#[async_trait]
pub trait SessionAuth: Send + Sync {
    async fn authenticate(&self, token: &str) -> Result<String, AuthError>;

    /// Mints a signed session token for `user_id`.
    fn issue_token(&self, user_id: &str) -> Result<String, AuthError>;
}

/// Server-side connection and block policy enforced before relaying transfers.
#[async_trait]
pub trait ConnectionPolicy: Send + Sync {
    async fn can_transfer(&self, sender_id: &str, recipient_id: &str) -> Result<bool, String>;
}

/// Permissive connection policy intended only for unit tests or local dev bootstrapping.
#[derive(Debug, Default)]
pub struct AllowAllConnections;

#[async_trait]
impl ConnectionPolicy for AllowAllConnections {
    async fn can_transfer(&self, _sender_id: &str, _recipient_id: &str) -> Result<bool, String> {
        Ok(true)
    }
}

/// HS256 JWT authenticator backed by `JWT_SECRET`.
#[derive(Debug, Clone)]
pub struct JwtSessionAuth {
    secret: String,
}

impl JwtSessionAuth {
    pub fn new(secret: impl Into<String>) -> Self {
        Self {
            secret: secret.into(),
        }
    }
}

#[async_trait]
impl SessionAuth for JwtSessionAuth {
    async fn authenticate(&self, token: &str) -> Result<String, AuthError> {
        if self.secret.is_empty() {
            return Err(AuthError::InvalidToken);
        }
        if token.trim().is_empty() {
            return Err(AuthError::MissingToken);
        }
        let claims = verify_hs256_jwt(token, &self.secret)?;
        Ok(claims.sub)
    }

    fn issue_token(&self, user_id: &str) -> Result<String, AuthError> {
        if self.secret.is_empty() {
            return Err(AuthError::InvalidToken);
        }
        sign_hs256_jwt(user_id, &self.secret, SESSION_TTL_SECS)
    }
}

/// Signs an HS256 JWT for a user ID with TTL in seconds.
pub fn sign_hs256_jwt(user_id: &str, secret: &str, ttl_secs: u64) -> Result<String, AuthError> {
    let now = unix_now_secs();
    let header_json = serde_json::json!({ "alg": "HS256", "typ": "JWT" });
    let claims = JwtClaims {
        sub: user_id.to_string(),
        iat: now,
        exp: now.saturating_add(ttl_secs),
        jti: crate::store::new_id("jti"),
    };

    let header_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&header_json).map_err(|_| AuthError::InvalidToken)?);
    let claims_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).map_err(|_| AuthError::InvalidToken)?);
    let signing_input = format!("{header_b64}.{claims_b64}");

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).map_err(|_| AuthError::InvalidToken)?;
    mac.update(signing_input.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());

    Ok(format!("{signing_input}.{sig_b64}"))
}

/// Verifies an HS256 JWT signature (constant-time) and expiration timestamp.
pub fn verify_hs256_jwt(token: &str, secret: &str) -> Result<JwtClaims, AuthError> {
    let mut parts = token.split('.');
    let header_b64 = parts.next().ok_or(AuthError::InvalidToken)?;
    let claims_b64 = parts.next().ok_or(AuthError::InvalidToken)?;
    let sig_b64 = parts.next().ok_or(AuthError::InvalidToken)?;
    if parts.next().is_some() {
        return Err(AuthError::InvalidToken);
    }

    let signing_input = format!("{header_b64}.{claims_b64}");
    let provided_sig = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| AuthError::InvalidToken)?;

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).map_err(|_| AuthError::InvalidToken)?;
    mac.update(signing_input.as_bytes());
    let expected_sig = mac.finalize().into_bytes();

    if !constant_time_eq(&expected_sig, &provided_sig) {
        return Err(AuthError::InvalidToken);
    }

    let header_bytes = URL_SAFE_NO_PAD
        .decode(header_b64)
        .map_err(|_| AuthError::InvalidToken)?;
    let header_val: serde_json::Value =
        serde_json::from_slice(&header_bytes).map_err(|_| AuthError::InvalidToken)?;
    if header_val.get("alg").and_then(|v| v.as_str()) != Some("HS256") {
        return Err(AuthError::InvalidToken);
    }

    let claims_bytes = URL_SAFE_NO_PAD
        .decode(claims_b64)
        .map_err(|_| AuthError::InvalidToken)?;
    let claims: JwtClaims =
        serde_json::from_slice(&claims_bytes).map_err(|_| AuthError::InvalidToken)?;

    if claims.sub.trim().is_empty() {
        return Err(AuthError::InvalidToken);
    }
    if unix_now_secs() >= claims.exp {
        return Err(AuthError::ExpiredToken);
    }

    Ok(claims)
}

/// Extracts `Authorization: Bearer <token>` from HTTP request headers.
pub fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    raw.strip_prefix("Bearer ").map(str::trim).filter(|s| !s.is_empty())
}

/// SHA-256 hex digest of a session token, used as the session lookup key so
/// raw JWTs are never stored at rest.
pub fn hash_session_token(token: &str) -> String {
    use sha2::Digest;
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// JWT + server-side session store authenticator: the signature is verified
/// first, then the token must map to a live (non-expired, non-revoked)
/// session. Logging out or revoking a device deletes the session row, which
/// immediately invalidates every token minted for it.
pub struct SessionStoreAuth {
    secret: String,
    sessions: Arc<dyn crate::store::accounts::SessionStore>,
}

impl SessionStoreAuth {
    pub fn new(
        secret: impl Into<String>,
        sessions: Arc<dyn crate::store::accounts::SessionStore>,
    ) -> Self {
        Self {
            secret: secret.into(),
            sessions,
        }
    }
}

#[async_trait]
impl SessionAuth for SessionStoreAuth {
    async fn authenticate(&self, token: &str) -> Result<String, AuthError> {
        if self.secret.is_empty() {
            return Err(AuthError::InvalidToken);
        }
        if token.trim().is_empty() {
            return Err(AuthError::MissingToken);
        }
        let claims = verify_hs256_jwt(token, &self.secret)?;
        let token_hash = hash_session_token(token);
        match self.sessions.get_session(&token_hash).await {
            Ok(Some(session))
                if session.user_id == claims.sub && session.expires_at_ms > unix_now_ms() =>
            {
                Ok(session.user_id)
            }
            _ => Err(AuthError::InvalidToken),
        }
    }

    fn issue_token(&self, user_id: &str) -> Result<String, AuthError> {
        if self.secret.is_empty() {
            return Err(AuthError::InvalidToken);
        }
        sign_hs256_jwt(user_id, &self.secret, SESSION_TTL_SECS)
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two tokens minted for the same user in the same second must differ.
    /// Identical tokens share one session row, so revoking one device can
    /// leave another device's session alive — seen in CI as the flaky
    /// `device_revoke_kills_that_devices_sessions_only` failure.
    #[test]
    fn same_user_tokens_issued_in_the_same_second_are_distinct() {
        let a = sign_hs256_jwt("usr_1", "secret", 3600).unwrap();
        let b = sign_hs256_jwt("usr_1", "secret", 3600).unwrap();
        assert_ne!(
            a, b,
            "tokens issued in the same second must not collide byte-for-byte"
        );
    }
}
