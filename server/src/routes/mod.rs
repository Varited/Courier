pub mod auth;
pub mod connections;
pub mod offline;

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde_json::json;

use crate::{auth::extract_bearer_token, ice::IceError, state::AppState};

pub(crate) async fn authenticate_http(state: &AppState, headers: &HeaderMap) -> Result<String, (StatusCode, Json<serde_json::Value>)> {
    let token = extract_bearer_token(headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "missing bearer token" })),
        )
    })?;

    state.auth.authenticate(token).await.map_err(|err| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": err.to_string() })),
        )
    })
}

/// `GET /api/v1/rtc/ice-servers`
pub async fn get_ice_servers(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err(resp) = authenticate_http(&state, &headers).await {
        return resp.into_response();
    }

    match state.ice.get_ice_servers().await {
        Ok(payload) => (StatusCode::OK, Json(payload)).into_response(),
        Err(IceError::NotConfigured) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "ICE servers are not configured" })),
        )
            .into_response(),
        Err(IceError::Upstream(msg)) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": msg })),
        )
            .into_response(),
    }
}

/// `GET /api/v1/transfers`
pub async fn list_transfers(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    match state.transfers.list_for_user(&user_id).await {
        Ok(transfers) => (StatusCode::OK, Json(json!({ "transfers": transfers }))).into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": err })),
        )
            .into_response(),
    }
}

/// `GET /api/v1/transfers/:id`
pub async fn get_transfer_detail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(transfer_id): Path<String>,
) -> impl IntoResponse {
    let user_id = match authenticate_http(&state, &headers).await {
        Ok(uid) => uid,
        Err(resp) => return resp.into_response(),
    };

    let record = match state.transfers.get_transfer(&transfer_id).await {
        Ok(Some(rec)) => rec,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "transfer not found" })),
            )
                .into_response();
        }
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": err })),
            )
                .into_response();
        }
    };

    if record.sender_id != user_id && record.recipient_id != user_id {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "forbidden" })),
        )
            .into_response();
    }

    match state.transfers.list_events(&transfer_id).await {
        Ok(events) => (
            StatusCode::OK,
            Json(json!({ "transfer": record, "events": events })),
        )
            .into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": err })),
        )
            .into_response(),
    }
}
