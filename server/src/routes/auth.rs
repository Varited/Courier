use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    auth::{extract_bearer_token, hash_session_token, SESSION_TTL_SECS},
    routes::authenticate_http,
    state::AppState,
    store::accounts::{AccountError, UserRecord},
};

const MIN_PASSWORD_LEN: usize = 8;
/// bcrypt cannot consume more than 72 bytes of password input.
const MAX_PASSWORD_BYTES: usize = 72;
const MAX_DEVICE_NAME_LEN: usize = 64;

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct VerifyRequest {
    pub email: String,
    pub token: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub device_name: Option<String>,
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/// Trims and lowercases an email address; rejects obviously malformed input.
pub(crate) fn normalize_email(raw: &str) -> Result<String, String> {
    let email = raw.trim().to_lowercase();
    if email.is_empty() || email.len() > 254 || email.contains(char::is_whitespace) {
        return Err("invalid email".into());
    }
    let (local, domain) = email.split_once('@').ok_or_else(|| "invalid email".to_string())?;
    if local.is_empty() || domain.is_empty() || !domain.contains('.') {
        return Err("invalid email".into());
    }
    if domain.starts_with('.') || domain.ends_with('.') || domain.contains("..") {
        return Err("invalid email".into());
    }
    Ok(email)
}

/// Exact-username rules: 3–32 chars, lowercase ASCII letters/digits/underscore.
pub(crate) fn validate_username(raw: &str) -> Result<String, String> {
    let username = raw.trim();
    if username.len() < 3 || username.len() > 32 {
        return Err("username must be 3-32 characters".into());
    }
    if !username
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
    {
        return Err("username may only contain lowercase letters, digits, and underscores".into());
    }
    Ok(username.to_string())
}

fn validate_password(raw: &str) -> Result<(), String> {
    if raw.len() < MIN_PASSWORD_LEN {
        return Err(format!("password must be at least {MIN_PASSWORD_LEN} characters"));
    }
    if raw.len() > MAX_PASSWORD_BYTES {
        return Err(format!("password must be at most {MAX_PASSWORD_BYTES} bytes"));
    }
    Ok(())
}

fn generate_token() -> String {
    let bytes: [u8; 32] = rand::random();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn account_error_response(err: AccountError) -> (StatusCode, Json<Value>) {
    match err {
        AccountError::DuplicateEmail => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "email already registered" })),
        ),
        AccountError::DuplicateUsername => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "username already taken" })),
        ),
        AccountError::InvalidToken => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid verification token" })),
        ),
        AccountError::NotFound => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "not found" })),
        ),
        AccountError::Internal(msg) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": msg })),
        ),
    }
}

fn user_json(user: &UserRecord) -> Value {
    json!({
        "id": user.id,
        "email": user.email,
        "username": user.username,
        "email_verified": user.email_verified,
    })
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// `POST /api/v1/auth/register` → `201 { user, verification_sent, dev_token? }`
pub async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> impl IntoResponse {
    let email = match normalize_email(&req.email) {
        Ok(e) => e,
        Err(msg) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    };
    let username = match validate_username(&req.username) {
        Ok(u) => u,
        Err(msg) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    };
    if let Err(msg) = validate_password(&req.password) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response();
    }

    let dev_skip = state.services.dev_skip_email_verify;
    let token = if dev_skip { None } else { Some(generate_token()) };

    // Send first so a delivery failure never leaves an unverifiable account
    // behind. Noop (local) delivery surfaces the token as `dev_token`.
    let mut dev_token = None;
    if let Some(t) = token.as_deref() {
        if let Err(err) = state.services.email.send_verification(&email, t).await {
            eprintln!("[auth] verification email failed: {err}");
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": "failed to send verification email" })),
            )
                .into_response();
        }
        if state.services.email.is_noop() {
            dev_token = Some(t.to_string());
        }
    }

    let password_hash = match bcrypt::hash(&req.password, bcrypt::DEFAULT_COST) {
        Ok(h) => h,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("hashing failed: {err}") })),
            )
                .into_response();
        }
    };

    match state
        .services
        .accounts
        .create_user(&email, &username, &password_hash, dev_skip, token.as_deref())
        .await
    {
        Ok(user) => {
            let mut body = json!({
                "user": user_json(&user),
                "verification_sent": token.is_some(),
            });
            if let Some(t) = dev_token {
                body["dev_token"] = json!(t);
            }
            (StatusCode::CREATED, Json(body)).into_response()
        }
        Err(err) => account_error_response(err).into_response(),
    }
}

/// `POST /api/v1/auth/verify` → `200 { user }`
pub async fn verify(
    State(state): State<AppState>,
    Json(req): Json<VerifyRequest>,
) -> impl IntoResponse {
    let email = match normalize_email(&req.email) {
        Ok(e) => e,
        Err(msg) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    };

    match state.services.accounts.verify_email(&email, &req.token).await {
        Ok(user) => (StatusCode::OK, Json(json!({ "user": user_json(&user) }))).into_response(),
        Err(err) => account_error_response(err).into_response(),
    }
}

/// `POST /api/v1/auth/login` → `200 { token, user, device, expires_at_ms }`
pub async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> impl IntoResponse {
    let email = match normalize_email(&req.email) {
        Ok(e) => e,
        Err(_) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "invalid credentials" })),
            )
                .into_response();
        }
    };

    let user = match state.services.accounts.find_user_by_email(&email).await {
        Ok(Some(u)) => u,
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "invalid credentials" })),
            )
                .into_response();
        }
        Err(err) => return account_error_response(err).into_response(),
    };

    if !user.email_verified {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "email not verified" })),
        )
            .into_response();
    }

    match bcrypt::verify(&req.password, &user.password_hash) {
        Ok(true) => {}
        _ => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "invalid credentials" })),
            )
                .into_response();
        }
    }

    let device_name = req
        .device_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Unknown device");
    let device_name: String = device_name.chars().take(MAX_DEVICE_NAME_LEN).collect();

    let device = match state.services.accounts.create_device(&user.id, &device_name).await {
        Ok(d) => d,
        Err(err) => return account_error_response(err).into_response(),
    };

    let token = match state.auth.issue_token(&user.id) {
        Ok(t) => t,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": err.to_string() })),
            )
                .into_response();
        }
    };

    let expires_at_ms = (crate::auth::unix_now_secs() + SESSION_TTL_SECS) * 1000;
    let token_hash = hash_session_token(&token);
    if let Err(err) = state
        .services
        .sessions
        .create_session(&token_hash, &user.id, &device.id, expires_at_ms)
        .await
    {
        return account_error_response(err).into_response();
    }

    (
        StatusCode::OK,
        Json(json!({
            "token": token,
            "user": user_json(&user),
            "device": {
                "id": device.id,
                "device_name": device.device_name,
            },
            "expires_at_ms": expires_at_ms,
        })),
    )
        .into_response()
}

/// `POST /api/v1/auth/logout` → `200 { ok }` — revokes the presented session.
pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let token = match extract_bearer_token(&headers) {
        Some(t) => t.to_string(),
        None => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "missing bearer token" })),
            )
                .into_response();
        }
    };
    // Validate the token before revoking so garbage tokens get a 401.
    if let Err(err) = state.auth.authenticate(&token).await {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": err.to_string() })),
        )
            .into_response();
    }

    let token_hash = hash_session_token(&token);
    let _ = state.services.sessions.delete_session(&token_hash).await;
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

/// `GET /api/v1/devices` → `200 { devices }` (authenticated user's devices).
pub async fn list_devices(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    match state.services.accounts.list_devices(&user_id).await {
        Ok(devices) => (StatusCode::OK, Json(json!({ "devices": devices }))).into_response(),
        Err(err) => account_error_response(err).into_response(),
    }
}

/// `DELETE /api/v1/devices/:id` → `200 { revoked }` — kills that device's
/// sessions too, so its JWTs stop working immediately.
pub async fn revoke_device(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(device_id): Path<String>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    match state.services.accounts.revoke_device(&user_id, &device_id).await {
        Ok(true) => {
            let _ = state
                .services
                .sessions
                .delete_sessions_for_device(&device_id)
                .await;
            // Nothing new may be sealed for a device that was signed out here.
            if let Err(err) = state
                .offline
                .store
                .remove_device_keys(&user_id, &device_id)
                .await
            {
                eprintln!("offline: could not remove a device's key: {err}");
            }
            (StatusCode::OK, Json(json!({ "revoked": true }))).into_response()
        }
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "device not found" })),
        )
            .into_response(),
        Err(err) => account_error_response(err).into_response(),
    }
}
