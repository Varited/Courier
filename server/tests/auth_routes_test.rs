mod common;

use std::sync::Arc;

use axum::http::StatusCode;
use common::*;
use courier_server::{
    build_router_with_state,
    email::NoopEmailSender,
    store::{
        accounts::{AccountStore, InMemoryAccountStore, InMemorySessionStore},
        connections::{InMemoryConnectionStore, StoreConnectionPolicy},
        signaling::InMemorySignalingStore,
        transfers::InMemoryTransferRepository,
    },
    AppState, Services,
};
use serde_json::json;

#[tokio::test]
async fn register_creates_user_and_sends_verification_email() {
    let stack = test_stack();

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "Ada@Example.COM", "username": "ada", "password": "supersecret1" }),
        None,
    )
    .await;

    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body["user"]["username"], "ada");
    assert_eq!(body["user"]["email"], "ada@example.com");
    assert_eq!(body["user"]["email_verified"], false);
    assert_eq!(body["verification_sent"], true);

    // a verification email with a token was actually recorded
    let token = stack.email.last_token_for("ada@example.com").await;
    assert!(token.is_some(), "expected a recorded verification token");
}

#[tokio::test]
async fn register_rejects_duplicate_username_and_email() {
    let stack = test_stack();
    let (_status, _) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "one@example.com", "username": "dup", "password": "supersecret1" }),
        None,
    )
    .await;

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "two@example.com", "username": "dup", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(body["error"].as_str().unwrap().contains("username"));

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "one@example.com", "username": "other", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(body["error"].as_str().unwrap().contains("email"));
}

#[tokio::test]
async fn register_validates_input() {
    let stack = test_stack();

    // bad username (uppercase / too short)
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "a@example.com", "username": "Ab", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // password too short
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "a@example.com", "username": "alice", "password": "short" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // malformed email
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "not-an-email", "username": "alice", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn verify_flow_allows_login_after_success() {
    let stack = test_stack();

    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "bob@example.com", "username": "bob", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    // login before verification is refused
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": "bob@example.com", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(body["error"].as_str().unwrap().contains("verif"));

    // wrong token is refused
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/verify",
        json!({ "email": "bob@example.com", "token": "bogus-token" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // correct token verifies
    let token = stack.email.last_token_for("bob@example.com").await.unwrap();
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/verify",
        json!({ "email": "bob@example.com", "token": token }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["user"]["email_verified"], true);

    // now login works
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": "bob@example.com", "password": "supersecret1", "device_name": "PC" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["token"].as_str().unwrap().split('.').count() == 3);
    assert_eq!(body["user"]["username"], "bob");
    assert_eq!(body["device"]["device_name"], "PC");
}

#[tokio::test]
async fn login_rejects_wrong_password_and_unknown_user() {
    let stack = test_stack();
    signup(&stack, "carol@example.com", "carol", "supersecret1").await;

    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": "carol@example.com", "password": "wrong-password" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": "ghost@example.com", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn authenticated_endpoints_reject_missing_and_revoked_tokens() {
    let stack = test_stack();
    let (user_id, token) = signup(&stack, "dave@example.com", "dave", "supersecret1").await;

    // missing token
    let (status, _) = get_json(&stack.app, "/api/v1/devices", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // garbage token
    let (status, _) = get_json(&stack.app, "/api/v1/devices", Some("garbage")).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // valid token
    let (status, body) = get_json(&stack.app, "/api/v1/devices", Some(&token)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["devices"].as_array().unwrap().len(), 1);
    assert_eq!(body["devices"][0]["device_name"], "Test Device");

    // logout invalidates the session
    let (status, _) = post_json(&stack.app, "/api/v1/auth/logout", json!({}), Some(&token)).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = get_json(&stack.app, "/api/v1/devices", Some(&token)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // sanity: user still exists, they just need to log in again
    assert!(stack
        .accounts
        .find_user_by_id(&user_id)
        .await
        .unwrap()
        .is_some());
}

#[tokio::test]
async fn device_revoke_kills_that_devices_sessions_only() {
    let stack = test_stack();
    let (_uid, token_a) = signup(&stack, "eve@example.com", "eve", "supersecret1").await;
    let token_b = login(&stack, "eve@example.com", "supersecret1", "Second Device").await;

    let (status, body) = get_json(&stack.app, "/api/v1/devices", Some(&token_a)).await;
    assert_eq!(status, StatusCode::OK);
    let devices = body["devices"].as_array().unwrap().clone();
    assert_eq!(devices.len(), 2);
    let device_a_id = devices
        .iter()
        .find(|d| d["device_name"] == "Test Device")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    // revoke device A
    let (status, _) = delete_json(&stack.app, &format!("/api/v1/devices/{device_a_id}"), Some(&token_b)).await;
    assert_eq!(status, StatusCode::OK);

    // device A's token is dead, device B's token still works
    let (status, _) = get_json(&stack.app, "/api/v1/devices", Some(&token_a)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = get_json(&stack.app, "/api/v1/devices", Some(&token_b)).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn device_revoke_refuses_foreign_devices() {
    let stack = test_stack();
    let (_uid_a, token_a) = signup(&stack, "fg@example.com", "fguy", "supersecret1").await;
    let (_uid_b, token_b) = signup(&stack, "grace@example.com", "grace", "supersecret1").await;

    // fg's device id (via fg's own session)
    let (status, body) = get_json(&stack.app, "/api/v1/devices", Some(&token_a)).await;
    assert_eq!(status, StatusCode::OK);
    let fg_device = body["devices"][0]["id"].as_str().unwrap().to_string();

    // grace tries to revoke fg's device — must not be allowed and must not leak existence
    let (status, _) = delete_json(&stack.app, &format!("/api/v1/devices/{fg_device}"), Some(&token_b)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // fg's session is unaffected
    let (status, _) = get_json(&stack.app, "/api/v1/devices", Some(&token_a)).await;
    assert_eq!(status, StatusCode::OK);

    // unknown device id is a 404 too
    let (status, _) = delete_json(&stack.app, "/api/v1/devices/no-such-device", Some(&token_b)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn repeated_login_reuses_device_row() {
    let stack = test_stack();
    let (_uid, _t1) = signup(&stack, "henry@example.com", "henry", "supersecret1").await;
    let t2 = login(&stack, "henry@example.com", "supersecret1", "Test Device").await;

    let (status, body) = get_json(&stack.app, "/api/v1/devices", Some(&t2)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["devices"].as_array().unwrap().len(),
        1,
        "same device_name should not create duplicate rows"
    );
}

#[tokio::test]
async fn dev_skip_mode_registers_verified_users() {
    let stack = test_stack_dev_skip();

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/auth/register",
        json!({ "email": "skip@example.com", "username": "skipper", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body["user"]["email_verified"], true);
    assert_eq!(body["verification_sent"], false);

    // login works immediately without verification
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/auth/login",
        json!({ "email": "skip@example.com", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn noop_email_mode_returns_dev_token_in_register_response() {
    // Without RESEND_API_KEY and without DEV_SKIP, the token must still be
    // reachable locally so developers can verify accounts.
    let accounts = Arc::new(InMemoryAccountStore::new());
    let sessions = Arc::new(InMemorySessionStore::new());
    let connections = Arc::new(InMemoryConnectionStore::new());
    let services = Services {
        accounts: accounts.clone(),
        sessions: sessions.clone(),
        connection_store: connections.clone(),
        email: Arc::new(NoopEmailSender),
        dev_skip_email_verify: false,
    };
    let auth = Arc::new(courier_server::auth::SessionStoreAuth::new(
        TEST_SECRET,
        sessions,
    ));
    let policy = Arc::new(StoreConnectionPolicy::new(connections));
    let state = AppState::with_services(
        auth,
        policy,
        Arc::new(courier_server::ice::EnvIceServerProvider::new(
            courier_server::ice::IceServerConfig::default(),
        )),
        Arc::new(InMemorySignalingStore::new()),
        Arc::new(InMemoryTransferRepository::new()),
        services,
    );
    let app = build_router_with_state(state);

    let (status, body) = post_json(
        &app,
        "/api/v1/auth/register",
        json!({ "email": "dev@example.com", "username": "devuser", "password": "supersecret1" }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let dev_token = body["dev_token"].as_str().expect("dev_token present").to_string();

    let (status, _) = post_json(
        &app,
        "/api/v1/auth/verify",
        json!({ "email": "dev@example.com", "token": dev_token }),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}
