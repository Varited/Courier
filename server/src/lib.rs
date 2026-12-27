use std::sync::Arc;

use axum::{
    routing::{delete, get, post, put},
    Json, Router,
};
use serde::Serialize;
use tower_http::cors::CorsLayer;

pub mod ai;
pub mod auth;
pub mod blob;
pub mod config;
pub mod email;
pub mod ice;
pub mod offline;
pub mod routes;
pub mod state;
pub mod store;
pub mod ws;

pub use state::{AppState, Services};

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
        // accounts & sessions
        .route("/auth/register", post(routes::auth::register))
        .route("/auth/verify", post(routes::auth::verify))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/devices", get(routes::auth::list_devices))
        .route("/devices/:id", delete(routes::auth::revoke_device))
        // people & connections (server-side permission enforced)
        .route("/location", put(routes::connections::update_location))
        .route("/users/lookup", get(routes::connections::lookup_user))
        .route("/connections", get(routes::connections::list_connections))
        .route("/connections/request", post(routes::connections::request_connection))
        .route(
            "/connections/:id/respond",
            post(routes::connections::respond_connection),
        )
        .route("/connections/:id/block", post(routes::connections::block_connection))
        .route("/connections/:id", delete(routes::connections::remove_connection))
        // transfers & signaling
        .route("/rtc/ice-servers", get(routes::get_ice_servers))
        .route("/transfers", get(routes::list_transfers))
        .route("/transfers/:id", get(routes::get_transfer_detail))
        // offline delivery
        .route("/device-keys", put(routes::offline::put_device_key))
        .route("/users/:id/device-keys", get(routes::offline::get_device_keys))
        .route("/offline", post(routes::offline::start))
        .route("/offline/:id", get(routes::offline::collect))
        .route("/offline/:id/complete", post(routes::offline::complete))
        // optional AI assistant proxy (Hack Club AI / OpenAI-compatible)
        .route("/ai/status", get(ai::ai_status))
        .route("/ai/analyze", post(ai::ai_analyze));

    Router::new()
        .route("/", get(root))
        .route("/health", get(health))
        .route("/ws", get(ws::ws_handler))
        .nest("/api/v1", api_v1)
        .layer(CorsLayer::permissive())
        .with_state(state)
}
