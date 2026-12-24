use std::sync::Arc;

use axum::{routing::get, Json, Router};
use serde::Serialize;
use tower_http::cors::CorsLayer;

pub mod auth;
pub mod config;
pub mod ice;
pub mod routes;
pub mod state;
pub mod store;
pub mod ws;

pub use state::AppState;

#[derive(Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub service: &'static str,
}

#[derive(Serialize)]
pub struct RootInfoResponse {
    pub status: &'static str,
    pub service: &'static str,
    pub health: &'static str,
    pub api_base: &'static str,
    pub ws: &'static str,
}

async fn root() -> Json<RootInfoResponse> {
    Json(RootInfoResponse {
        status: "ok",
        service: "courier-server",
        health: "/health",
        api_base: "/api/v1",
        ws: "/ws",
    })
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        service: "courier-server",
    })
}

/// Builds the Axum router with default in-memory state (preserves root `/health` for smoke tests).
pub fn build_router() -> Router {
    let default_state = AppState::new(
        Arc::new(auth::JwtSessionAuth::new("")),
        Arc::new(auth::AllowAllConnections),
        Arc::new(ice::EnvIceServerProvider::new(ice::IceServerConfig::default())),
        Arc::new(store::signaling::InMemorySignalingStore::new()),
        Arc::new(store::transfers::InMemoryTransferRepository::new()),
    );
    build_router_with_state(default_state)
}

/// Builds the Axum router with explicitly wired auth, ICE, Redis signaling, and Postgres stores.
pub fn build_router_with_state(state: AppState) -> Router {
    let api_v1 = Router::new()
        .route("/health", get(health))
        .route("/rtc/ice-servers", get(routes::get_ice_servers))
        .route("/transfers", get(routes::list_transfers))
        .route("/transfers/:id", get(routes::get_transfer_detail));

    Router::new()
        .route("/", get(root))
        .route("/health", get(health))
        .route("/ws", get(ws::ws_handler))
        .nest("/api/v1", api_v1)
        .layer(CorsLayer::permissive())
        .with_state(state)
}
