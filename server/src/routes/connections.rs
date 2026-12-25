use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    routes::authenticate_http,
    state::{AppState, UserLocation},
    store::connections::{ConnectionError, ConnectionRecord},
};

// ---------------------------------------------------------------------------
// Request bodies / queries
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct LookupQuery {
    pub username: String,
}

#[derive(Debug, Deserialize)]
pub struct ConnectionRequest {
    pub username: String,
}

#[derive(Debug, Deserialize)]
pub struct RespondRequest {
    pub accept: bool,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn connection_error_response(err: ConnectionError) -> (StatusCode, Json<Value>) {
    match err {
        ConnectionError::NotFound => (StatusCode::NOT_FOUND, Json(json!({ "error": "not found" }))),
        ConnectionError::Forbidden => (StatusCode::FORBIDDEN, Json(json!({ "error": "forbidden" }))),
        ConnectionError::AlreadyExists => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "connection already exists" })),
        ),
        ConnectionError::SelfRequest => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "cannot connect to yourself" })),
        ),
        ConnectionError::NotPending => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "connection request is no longer pending" })),
        ),
        ConnectionError::Internal(msg) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": msg })),
        ),
    }
}

/// Builds the wire shape used by every connection response: the record plus
/// the peer's public identity so the UI never needs a second round trip.
async fn connection_json(
    state: &AppState,
    record: &ConnectionRecord,
    viewer_id: &str,
) -> Value {
    let peer_id = if record.requester_id == viewer_id {
        record.recipient_id.clone()
    } else {
        record.requester_id.clone()
    };
    let peer_username = state
        .services
        .accounts
        .find_user_by_id(&peer_id)
        .await
        .ok()
        .flatten()
        .map(|u| u.username);

    let peer_location = state.locations.read().await.get(&peer_id).cloned();

    json!({
        "id": record.id,
        "requester_id": record.requester_id,
        "recipient_id": record.recipient_id,
        "state": record.state,
        "peer_id": peer_id,
        "peer_username": peer_username,
        "peer_location": peer_location,
        "created_at_ms": record.created_at_ms,
        "updated_at_ms": record.updated_at_ms,
    })
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// `PUT /api/v1/location` → `200 { location }`
/// Stores the authenticated user's approximate globe coordinates and shares
/// them with connected peers over WebSocket.
pub async fn update_location(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<UserLocation>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };
    if !body.lat.is_finite()
        || !body.lon.is_finite()
        || !(-90.0..=90.0).contains(&body.lat)
        || !(-180.0..=180.0).contains(&body.lon)
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid coordinates" })),
        )
            .into_response();
    }
    let location = UserLocation {
        lat: body.lat,
        lon: body.lon,
        label: body.label.trim().chars().take(64).collect(),
    };
    state
        .locations
        .write()
        .await
        .insert(user_id.clone(), location.clone());

    let payload = json!({
        "event": "presence:location",
        "data": {
            "user_id": user_id,
            "location": location,
        }
    });
    if let Ok(text) = serde_json::to_string(&payload) {
        state.hub.broadcast_except(&user_id, &text).await;
    }

    (StatusCode::OK, Json(json!({ "location": location }))).into_response()
}

/// `GET /api/v1/users/lookup?username=<exact>` → `200 { user }`
/// Exact username match only; blocked pairs are hidden (404).
pub async fn lookup_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<LookupQuery>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    let username = query.username.trim();
    if username.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "username is required" })),
        )
            .into_response();
    }

    let target = match state.services.accounts.find_user_by_username(username).await {
        Ok(Some(u)) => u,
        Ok(None) => {
            return (StatusCode::NOT_FOUND, Json(json!({ "error": "user not found" })))
                .into_response();
        }
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": err.to_string() })),
            )
                .into_response();
        }
    };

    // Never reveal users who blocked you (or whom you blocked).
    let blocked = state
        .services
        .connection_store
        .is_blocked(&user_id, &target.id)
        .await
        .unwrap_or(true);
    if blocked || target.id == user_id {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "user not found" })))
            .into_response();
    }

    (
        StatusCode::OK,
        Json(json!({ "user": { "id": target.id, "username": target.username } })),
    )
        .into_response()
}

/// `GET /api/v1/connections` → `200 { connections, incoming, outgoing }`
pub async fn list_connections(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    let lists = match state.services.connection_store.list_for_user(&user_id).await {
        Ok(l) => l,
        Err(err) => return connection_error_response(err).into_response(),
    };

    let mut accepted = Vec::with_capacity(lists.accepted.len());
    for c in &lists.accepted {
        accepted.push(connection_json(&state, c, &user_id).await);
    }
    let mut incoming = Vec::with_capacity(lists.incoming.len());
    for c in &lists.incoming {
        incoming.push(connection_json(&state, c, &user_id).await);
    }
    let mut outgoing = Vec::with_capacity(lists.outgoing.len());
    for c in &lists.outgoing {
        outgoing.push(connection_json(&state, c, &user_id).await);
    }

    (
        StatusCode::OK,
        Json(json!({
            "connections": accepted,
            "incoming": incoming,
            "outgoing": outgoing,
        })),
    )
        .into_response()
}

/// `POST /api/v1/connections/request` → `201 { connection }`
pub async fn request_connection(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ConnectionRequest>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    let username = req.username.trim();
    if username.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "username is required" })),
        )
            .into_response();
    }

    let target = match state.services.accounts.find_user_by_username(username).await {
        Ok(Some(u)) => u,
        Ok(None) => {
            return (StatusCode::NOT_FOUND, Json(json!({ "error": "user not found" })))
                .into_response();
        }
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": err.to_string() })),
            )
                .into_response();
        }
    };

    // Server-side block check: blocked pairs cannot see or request each other.
    let blocked = state
        .services
        .connection_store
        .is_blocked(&user_id, &target.id)
        .await
        .unwrap_or(true);
    if blocked {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "user not found" })))
            .into_response();
    }

    match state
        .services
        .connection_store
        .create_request(&user_id, &target.id)
        .await
    {
        Ok(record) => {
            let body = json!({ "connection": connection_json(&state, &record, &user_id).await });
            (StatusCode::CREATED, Json(body)).into_response()
        }
        Err(err) => connection_error_response(err).into_response(),
    }
}

/// `POST /api/v1/connections/:id/respond` → `200 { connection }`
/// Only the recipient of a pending request may accept or decline.
pub async fn respond_connection(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(connection_id): Path<String>,
    Json(req): Json<RespondRequest>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    match state
        .services
        .connection_store
        .respond(&connection_id, &user_id, req.accept)
        .await
    {
        Ok(record) => {
            let body = json!({ "connection": connection_json(&state, &record, &user_id).await });
            (StatusCode::OK, Json(body)).into_response()
        }
        Err(err) => connection_error_response(err).into_response(),
    }
}

/// `POST /api/v1/connections/:id/block` → `200 { blocked }`
/// Blocks the other participant server-side and dissolves the connection.
pub async fn block_connection(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(connection_id): Path<String>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    let record = match state
        .services
        .connection_store
        .get(&connection_id)
        .await
    {
        Ok(Some(r)) => r,
        Ok(None) => {
            return (StatusCode::NOT_FOUND, Json(json!({ "error": "not found" })))
                .into_response();
        }
        Err(err) => return connection_error_response(err).into_response(),
    };

    if record.requester_id != user_id && record.recipient_id != user_id {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "forbidden" }))).into_response();
    }

    let other = if record.requester_id == user_id {
        record.recipient_id.clone()
    } else {
        record.requester_id.clone()
    };

    match state.services.connection_store.block(&user_id, &other).await {
        Ok(()) => (StatusCode::OK, Json(json!({ "blocked": true }))).into_response(),
        Err(err) => connection_error_response(err).into_response(),
    }
}

/// `DELETE /api/v1/connections/:id` → `200 { removed }`
pub async fn remove_connection(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(connection_id): Path<String>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    match state
        .services
        .connection_store
        .remove(&connection_id, &user_id)
        .await
    {
        Ok(true) => (StatusCode::OK, Json(json!({ "removed": true }))).into_response(),
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "not found" })),
        )
            .into_response(),
        Err(err) => connection_error_response(err).into_response(),
    }
}
