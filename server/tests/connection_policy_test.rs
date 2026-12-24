//! Unit tests for the in-memory connection store and the DB-backed
//! `ConnectionPolicy` that replaces `AllowAllConnections` in production.

use std::sync::Arc;

use courier_server::{
    auth::ConnectionPolicy,
    store::connections::{
        ConnectionError, ConnectionState, ConnectionStore, InMemoryConnectionStore,
        StoreConnectionPolicy,
    },
};

async fn accepted_pair() -> (InMemoryConnectionStore, String, String, String) {
    let store = InMemoryConnectionStore::new();
    let alice = "usr_alice".to_string();
    let bob = "usr_bob".to_string();

    let conn = store.create_request(&alice, &bob).await.unwrap();
    store.respond(&conn.id, &bob, true).await.unwrap();
    (store, conn.id, alice, bob)
}

#[tokio::test]
async fn create_request_rejects_duplicates_and_self_requests() {
    let store = InMemoryConnectionStore::new();
    let a = "usr_a".to_string();
    let b = "usr_b".to_string();

    let conn = store.create_request(&a, &b).await.unwrap();
    assert_eq!(conn.state, ConnectionState::Pending);

    // duplicate (either direction) is rejected
    assert!(matches!(
        store.create_request(&a, &b).await,
        Err(ConnectionError::AlreadyExists)
    ));
    assert!(matches!(
        store.create_request(&b, &a).await,
        Err(ConnectionError::AlreadyExists)
    ));

    // self request rejected
    assert!(matches!(
        store.create_request(&a, &a).await,
        Err(ConnectionError::SelfRequest)
    ));

    // after removal the pair can reconnect
    store.remove(&conn.id, &a).await.unwrap();
    assert!(store.create_request(&a, &b).await.is_ok());
}

#[tokio::test]
async fn respond_enforces_recipient_and_state() {
    let store = InMemoryConnectionStore::new();
    let a = "usr_a".to_string();
    let b = "usr_b".to_string();
    let stranger = "usr_c".to_string();

    let conn = store.create_request(&a, &b).await.unwrap();

    // only the recipient may respond
    assert!(matches!(
        store.respond(&conn.id, &a, true).await,
        Err(ConnectionError::Forbidden)
    ));
    assert!(matches!(
        store.respond(&conn.id, &stranger, true).await,
        Err(ConnectionError::Forbidden)
    ));
    // unknown id
    assert!(matches!(
        store.respond("nope", &b, true).await,
        Err(ConnectionError::NotFound)
    ));

    // decline keeps the record but marks it declined
    let declined = store.respond(&conn.id, &b, false).await.unwrap();
    assert_eq!(declined.state, ConnectionState::Declined);

    // declined records cannot be responded to again
    assert!(matches!(
        store.respond(&conn.id, &b, true).await,
        Err(ConnectionError::NotPending)
    ));
}

#[tokio::test]
async fn block_removes_connection_and_blocks_either_direction() {
    let (store, conn_id, alice, bob) = accepted_pair().await;

    store.block(&alice, &bob).await.unwrap();

    // connection gone
    assert!(store.get(&conn_id).await.unwrap().is_none());
    // blocked in both directions
    assert!(store.is_blocked(&alice, &bob).await.unwrap());
    assert!(store.is_blocked(&bob, &alice).await.unwrap());
    // unrelated pair not blocked
    assert!(!store.is_blocked(&alice, "usr_carol").await.unwrap());
    // no active connection remains
    assert!(!store.are_connected(&alice, &bob).await.unwrap());
}

#[tokio::test]
async fn remove_requires_participant() {
    let (store, conn_id, alice, _bob) = accepted_pair().await;

    assert!(matches!(
        store.remove(&conn_id, "usr_mallory").await,
        Err(ConnectionError::Forbidden)
    ));
    assert!(store.remove(&conn_id, &alice).await.unwrap());
    assert!(matches!(
        store.remove(&conn_id, &alice).await,
        Err(ConnectionError::NotFound)
    ));
}

#[tokio::test]
async fn store_policy_only_allows_accepted_unblocked_pairs() {
    let store = Arc::new(InMemoryConnectionStore::new());
    let policy = StoreConnectionPolicy::new(store.clone());

    let alice = "usr_alice";
    let bob = "usr_bob";

    // no connection at all
    assert!(!policy.can_transfer(alice, bob).await.unwrap());

    // pending is not enough
    let conn = store.create_request(alice, bob).await.unwrap();
    assert!(!policy.can_transfer(alice, bob).await.unwrap());
    assert!(!policy.can_transfer(bob, alice).await.unwrap());

    // accepted allows transfer in both directions
    store.respond(&conn.id, bob, true).await.unwrap();
    assert!(policy.can_transfer(alice, bob).await.unwrap());
    assert!(policy.can_transfer(bob, alice).await.unwrap());

    // blocking revokes transfer permission
    store.block(bob, alice).await.unwrap();
    assert!(!policy.can_transfer(alice, bob).await.unwrap());
    assert!(!policy.can_transfer(bob, alice).await.unwrap());
}

#[tokio::test]
async fn policy_shares_state_with_live_store() {
    // The policy must observe mutations made through the same store Arc —
    // this is how main.rs wires it.
    let store = Arc::new(InMemoryConnectionStore::new());
    let policy = StoreConnectionPolicy::new(store.clone());

    let conn = store.create_request("usr_a", "usr_b").await.unwrap();
    assert!(!policy.can_transfer("usr_a", "usr_b").await.unwrap());

    store.respond(&conn.id, "usr_b", true).await.unwrap();
    assert!(policy.can_transfer("usr_a", "usr_b").await.unwrap());
}
