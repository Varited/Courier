mod common;

use axum::http::StatusCode;
use common::*;
use serde_json::json;

#[tokio::test]
async fn lookup_requires_auth_and_matches_exact_username() {
    let stack = test_stack();
    signup(&stack, "zed@example.com", "zed", "supersecret1").await;

    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=zed", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (_, tok) = signup(&stack, "querier@example.com", "querier", "supersecret1").await;

    let (status, body) = get_json(&stack.app, "/api/v1/users/lookup?username=zed", Some(&tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["user"]["username"], "zed");
    assert!(body["user"]["id"].as_str().unwrap().starts_with("usr_"));
    // public lookup must not leak email
    assert!(body["user"]["email"].is_null());

    // exact match only — no partial, no wrong case
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=ze", Some(&tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=ZED", Some(&tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=ghost", Some(&tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn connection_request_flow_creates_pending_request() {
    let stack = test_stack();
    let (alice_id, alice_tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;
    let (bob_id, bob_tok) = signup(&stack, "bob@example.com", "bob", "supersecret1").await;

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body["connection"]["state"], "pending");
    assert_eq!(body["connection"]["requester_id"], alice_id);
    assert_eq!(body["connection"]["recipient_id"], bob_id);
    let conn_id = body["connection"]["id"].as_str().unwrap().to_string();

    // bob sees it as incoming with alice's username resolved
    let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(&bob_tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["incoming"].as_array().unwrap().len(), 1);
    assert_eq!(body["incoming"][0]["id"], conn_id);
    assert_eq!(body["incoming"][0]["peer_username"], "alice");
    assert!(body["connections"].as_array().unwrap().is_empty());

    // alice sees it as outgoing
    let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(&alice_tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["outgoing"].as_array().unwrap().len(), 1);
    assert_eq!(body["outgoing"][0]["peer_username"], "bob");

    // duplicate request is a conflict
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn connection_request_rejects_self_unknown_and_unauthed() {
    let stack = test_stack();
    let (_uid, tok) = signup(&stack, "solo@example.com", "solo", "supersecret1").await;

    let (status, _) = post_json(&stack.app, "/api/v1/connections/request", json!({ "username": "solo" }), Some(&tok)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = post_json(&stack.app, "/api/v1/connections/request", json!({ "username": "ghost" }), Some(&tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = post_json(&stack.app, "/api/v1/connections/request", json!({ "username": "ghost" }), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn respond_requires_recipient_and_pending_state() {
    let stack = test_stack();
    let (_a_id, alice_tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;
    let (_b_id, bob_tok) = signup(&stack, "bob@example.com", "bob", "supersecret1").await;

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let conn_id = body["connection"]["id"].as_str().unwrap().to_string();

    // requester (alice) cannot respond to her own request
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": true }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // stranger cannot respond
    let (_c_id, carol_tok) = signup(&stack, "carol@example.com", "carol", "supersecret1").await;
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": true }),
        Some(&carol_tok),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // unknown connection id
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/connections/conn_missing/respond",
        json!({ "accept": true }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // bob accepts
    let (status, body) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": true }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["connection"]["state"], "accepted");

    // both sides now list it under connections
    for tok in [&alice_tok, &bob_tok] {
        let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(tok)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["connections"].as_array().unwrap().len(), 1);
        assert!(body["incoming"].as_array().unwrap().is_empty());
        assert!(body["outgoing"].as_array().unwrap().is_empty());
    }

    // responding twice is a conflict
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": false }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn declined_request_can_be_rerequested() {
    let stack = test_stack();
    let (_a, alice_tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;
    let (_b, bob_tok) = signup(&stack, "bob@example.com", "bob", "supersecret1").await;

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let conn_id = body["connection"]["id"].as_str().unwrap().to_string();

    // bob declines
    let (status, body) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": false }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["connection"]["state"], "declined");

    // not visible as an active connection for either side
    let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(&alice_tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["connections"].as_array().unwrap().is_empty());
    assert!(body["outgoing"].as_array().unwrap().is_empty());

    // alice may ask again
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

#[tokio::test]
async fn remove_connection_deletes_accepted_pair() {
    let stack = test_stack();
    let (_a, alice_tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;
    let (_b, bob_tok) = signup(&stack, "bob@example.com", "bob", "supersecret1").await;

    let (status, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    let conn_id = body["connection"]["id"].as_str().unwrap().to_string();
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": true }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // a stranger cannot remove someone else's connection
    let (_c, carol_tok) = signup(&stack, "carol@example.com", "carol", "supersecret1").await;
    let (status, _) = delete_json(&stack.app, &format!("/api/v1/connections/{conn_id}"), Some(&carol_tok)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // either participant may remove it
    let (status, body) = delete_json(&stack.app, &format!("/api/v1/connections/{conn_id}"), Some(&alice_tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["removed"], true);

    let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(&bob_tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["connections"].as_array().unwrap().is_empty());

    // removing again is a 404
    let (status, _) = delete_json(&stack.app, &format!("/api/v1/connections/{conn_id}"), Some(&bob_tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn block_hides_user_and_kills_connection() {
    let stack = test_stack();
    let (_a, alice_tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;
    let (_b, bob_tok) = signup(&stack, "bob@example.com", "bob", "supersecret1").await;

    // establish an accepted connection first
    let (status, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    let conn_id = body["connection"]["id"].as_str().unwrap().to_string();
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/respond"),
        json!({ "accept": true }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // alice blocks bob via the connection
    let (status, body) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{conn_id}/block"),
        json!({}),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["blocked"], true);

    // connection is gone for both sides
    for tok in [&alice_tok, &bob_tok] {
        let (status, body) = get_json(&stack.app, "/api/v1/connections", Some(tok)).await;
        assert_eq!(status, StatusCode::OK);
        assert!(body["connections"].as_array().unwrap().is_empty());
    }

    // bob is hidden from alice's lookup and vice versa
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=bob", Some(&alice_tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=alice", Some(&bob_tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // bob cannot re-request alice (blocked either direction)
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "alice" }),
        Some(&bob_tok),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // alice cannot re-request bob either
    let (status, _) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": "bob" }),
        Some(&alice_tok),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // an unrelated user can still find both of them
    let (_c, carol_tok) = signup(&stack, "carol@example.com", "carol", "supersecret1").await;
    let (status, _) = get_json(&stack.app, "/api/v1/users/lookup?username=bob", Some(&carol_tok)).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn block_via_nonexistent_connection_is_404() {
    let stack = test_stack();
    let (_a, tok) = signup(&stack, "alice@example.com", "alice", "supersecret1").await;

    let (status, _) = post_json(&stack.app, "/api/v1/connections/conn_x/block", json!({}), Some(&tok)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // unauthenticated access to every connection route is rejected
    let (status, _) = get_json(&stack.app, "/api/v1/connections", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = post_json(&stack.app, "/api/v1/connections/request", json!({ "username": "x" }), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = post_json(&stack.app, "/api/v1/connections/c1/respond", json!({ "accept": true }), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = post_json(&stack.app, "/api/v1/connections/c1/block", json!({}), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = delete_json(&stack.app, "/api/v1/connections/c1", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
