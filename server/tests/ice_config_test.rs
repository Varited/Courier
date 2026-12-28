use std::sync::Arc;

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use courier_server::{
    auth::{sign_hs256_jwt, AllowAllConnections, JwtSessionAuth},
    build_router_with_state,
    ice::{EnvIceServerProvider, IceServer, IceServerConfig, IceServerProvider, MeteredRestIceProvider},
    store::{
        signaling::InMemorySignalingStore,
        transfers::InMemoryTransferRepository,
    },
    AppState,
};
use tower::ServiceExt;

#[tokio::test]
async fn ice_servers_endpoint_requires_auth() {
    let ice = Arc::new(EnvIceServerProvider::new(IceServerConfig {
        stun_url: Some("stun:stun.l.google.com:19302".into()),
        turn_url: Some("turn:a.relay.metered.ca:80".into()),
        turn_username: Some("u".into()),
        turn_password: Some("p".into()),
    }));

    let state = AppState::new(
        Arc::new(JwtSessionAuth::new("test-secret-key")),
        Arc::new(AllowAllConnections),
        ice,
        Arc::new(InMemorySignalingStore::new()),
        Arc::new(InMemoryTransferRepository::new()),
    );
    let app = build_router_with_state(state);

    let res = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/rtc/ice-servers")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn ice_servers_endpoint_returns_google_stun_and_metered_turn() {
    let secret = "test-secret-key";
    let token = sign_hs256_jwt("alice", secret, 3600).unwrap();

    let ice = Arc::new(EnvIceServerProvider::new(IceServerConfig {
        stun_url: Some("stun:stun.l.google.com:19302".into()),
        turn_url: Some("turn:a.relay.metered.ca:80".into()),
        turn_username: Some("test-user".into()),
        turn_password: Some("test-pass".into()),
    }));

    let state = AppState::new(
        Arc::new(JwtSessionAuth::new(secret)),
        Arc::new(AllowAllConnections),
        ice,
        Arc::new(InMemorySignalingStore::new()),
        Arc::new(InMemoryTransferRepository::new()),
    );
    let app = build_router_with_state(state);

    let res = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/rtc/ice-servers")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(res.status(), StatusCode::OK);
    let body = axum::body::to_bytes(res.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let servers = json["ice_servers"].as_array().unwrap();
    assert_eq!(servers.len(), 4);
    assert_eq!(servers[0]["urls"], "stun:stun.l.google.com:19302");
    assert_eq!(servers[1]["urls"], "turn:a.relay.metered.ca:80");
    assert_eq!(servers[1]["username"], "test-user");
    assert_eq!(servers[1]["credential"], "test-pass");
    assert_eq!(servers[2]["urls"], "turn:a.relay.metered.ca:443?transport=tcp");
    assert_eq!(servers[2]["username"], "test-user");
    assert_eq!(servers[2]["credential"], "test-pass");
    assert_eq!(servers[3]["urls"], "turns:a.relay.metered.ca:443?transport=tcp");
    assert_eq!(servers[3]["username"], "test-user");
    assert_eq!(servers[3]["credential"], "test-pass");
}

#[tokio::test]
async fn metered_rest_provider_combines_stun_with_dynamic_turn_response() {
    use axum::{routing::get, Json, Router};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();

    let mock_server = Router::new().route(
        "/api/v1/turn/credentials",
        get(|| async {
            Json(vec![IceServer {
                urls: "turn:standard.relay.metered.ca:80".into(),
                username: Some("dyn-user".into()),
                credential: Some("dyn-pass".into()),
            }])
        }),
    );

    let handle = tokio::spawn(async move {
        axum::serve(listener, mock_server).await.unwrap();
    });

    let provider = MeteredRestIceProvider::new(
        format!("http://{addr}/api/v1/turn/credentials"),
        "unit-test-api-key",
        Some("stun:stun.l.google.com:19302".into()),
    );
    let resp = provider.get_ice_servers().await.unwrap();
    assert_eq!(resp.ice_servers.len(), 2);
    assert_eq!(resp.ice_servers[0].urls, "stun:stun.l.google.com:19302");
    assert_eq!(resp.ice_servers[1].username.as_deref(), Some("dyn-user"));

    handle.abort();
}
