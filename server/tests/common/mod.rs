#![allow(dead_code)]

//! Shared harness for backend route tests: builds a full in-memory stack
//! (auth + sessions + accounts + connections + policy + recording email).

use std::sync::Arc;

use axum::{
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use courier_server::{
    auth::SessionStoreAuth,
    build_router_with_state,
    email::RecordingEmailSender,
    ice::{EnvIceServerProvider, IceServerConfig},
    offline::Offline,
    store::{
        accounts::{InMemoryAccountStore, InMemorySessionStore},
        connections::{InMemoryConnectionStore, StoreConnectionPolicy},
        signaling::InMemorySignalingStore,
        transfers::InMemoryTransferRepository,
    },
    AppState, Services,
};
use serde_json::{json, Value};
use tower::ServiceExt;

pub const TEST_SECRET: &str = "test-secret";

pub struct TestStack {
    pub app: Router,
    pub email: Arc<RecordingEmailSender>,
    pub sessions: Arc<InMemorySessionStore>,
    pub accounts: Arc<InMemoryAccountStore>,
    pub connections: Arc<InMemoryConnectionStore>,
    pub state: AppState,
}

/// Builds a router with in-memory stores, session-backed auth, the real
/// store-backed connection policy, and a recording email sender.
pub fn test_stack() -> TestStack {
    build_stack(false, Offline::default())
}

/// Same as [`test_stack`] but with `DEV_SKIP_EMAIL_VERIFY` semantics enabled.
pub fn test_stack_dev_skip() -> TestStack {
    build_stack(true, Offline::default())
}

/// Same as [`test_stack_dev_skip`], with somewhere for files to wait.
pub fn test_stack_offline(offline: Offline) -> TestStack {
    build_stack(true, offline)
}

fn build_stack(dev_skip_email_verify: bool, offline: Offline) -> TestStack {
    let accounts = Arc::new(InMemoryAccountStore::new());
    let sessions = Arc::new(InMemorySessionStore::new());
    let connections = Arc::new(InMemoryConnectionStore::new());
    let email = Arc::new(RecordingEmailSender::new());

    let services = Services {
        accounts: accounts.clone(),
        sessions: sessions.clone(),
        connection_store: connections.clone(),
        email: email.clone(),
        dev_skip_email_verify,
    };

    let auth = Arc::new(SessionStoreAuth::new(TEST_SECRET, sessions.clone()));
    let policy = Arc::new(StoreConnectionPolicy::new(connections.clone()));

    let state = AppState::with_services(
        auth,
        policy,
        Arc::new(EnvIceServerProvider::new(IceServerConfig::default())),
        Arc::new(InMemorySignalingStore::new()),
        Arc::new(InMemoryTransferRepository::new()),
        services,
    )
    .with_offline(offline);

    TestStack {
        app: build_router_with_state(state.clone()),
        state,
        email,
        sessions,
        accounts,
        connections,
    }
}

pub async fn post_json(
    app: &Router,
    uri: &str,
    body: Value,
    token: Option<&str>,
) -> (StatusCode, Value) {
    send_json(app, "POST", uri, body, token).await
}

pub async fn get_json(app: &Router, uri: &str, token: Option<&str>) -> (StatusCode, Value) {
    send_json(app, "GET", uri, Value::Null, token).await
}

pub async fn put_json(
    app: &Router,
    uri: &str,
    body: Value,
    token: Option<&str>,
) -> (StatusCode, Value) {
    send_json(app, "PUT", uri, body, token).await
}

pub async fn delete_json(app: &Router, uri: &str, token: Option<&str>) -> (StatusCode, Value) {
    send_json(app, "DELETE", uri, Value::Null, token).await
}

async fn send_json(
    app: &Router,
    method: &str,
    uri: &str,
    body: Value,
    token: Option<&str>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        builder = builder.header("Authorization", format!("Bearer {t}"));
    }
    let req = if method == "GET" || method == "DELETE" {
        builder.body(Body::empty()).unwrap()
    } else {
        builder
            .header("Content-Type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    };

    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, json)
}

/// Registers a user, completes email verification, and logs in.
/// Returns `(user_id, jwt_token)`.
pub async fn signup(stack: &TestStack, email: &str, username: &str, password: &str) -> (String, String) {
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": email, "username": username, "password": password }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "register failed: {body}");
    let user_id = body["user"]["id"].as_str().unwrap().to_string();

    let verify_needed = body["verification_sent"].as_bool().unwrap_or(false);
    if verify_needed {
        let token = stack
            .email
            .last_token_for(email)
            .await
            .expect("verification email should be recorded");
        let (v_status, v_body) = post_json(
            &stack.app,
            "/api/v1/auth/verify",
            json!({ "email": email, "token": token }),
            None,
        )
        .await;
        assert_eq!(v_status, StatusCode::OK, "verify failed: {v_body}");
    }

    let token = login(stack, email, password, "Test Device").await;
    (user_id, token)
}

pub async fn login(stack: &TestStack, email: &str, password: &str, device: &str) -> String {
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": email, "password": password, "device_name": device }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "login failed: {body}");
    body["token"].as_str().unwrap().to_string()
}
