//! End-to-end: the WebSocket transfer path enforces the real store-backed
//! connection/block policy (no `AllowAllConnections` in this stack).

use std::sync::Arc;

use courier_server::{
    auth::{sign_hs256_jwt, JwtSessionAuth},
    build_router_with_state,
    ice::{EnvIceServerProvider, IceServerConfig},
    store::{
        connections::{ConnectionStore, InMemoryConnectionStore, StoreConnectionPolicy},
        signaling::InMemorySignalingStore,
        transfers::InMemoryTransferRepository,
    },
    AppState,
};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio_tungstenite::{connect_async, tungstenite::Message};

async fn spawn_server(
    secret: &str,
    connections: Arc<InMemoryConnectionStore>,
) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();

    let state = AppState::new(
        Arc::new(JwtSessionAuth::new(secret)),
        Arc::new(StoreConnectionPolicy::new(connections)),
        Arc::new(EnvIceServerProvider::new(IceServerConfig::default())),
        Arc::new(InMemorySignalingStore::new()),
        Arc::new(InMemoryTransferRepository::new()),
    );

    let app = build_router_with_state(state);
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    format!("ws://{addr}")
}

#[tokio::test]
async fn ws_transfer_request_allowed_only_for_accepted_connection() {
    let secret = "ws-store-policy-secret";
    let connections = Arc::new(InMemoryConnectionStore::new());

    // alice ↔ bob get an accepted connection in the store
    let conn = connections.create_request("alice", "bob").await.unwrap();
    connections.respond(&conn.id, "bob", true).await.unwrap();

    let base_ws = spawn_server(secret, connections.clone()).await;

    let alice_tok = sign_hs256_jwt("alice", secret, 3600).unwrap();
    let bob_tok = sign_hs256_jwt("bob", secret, 3600).unwrap();
    let mallory_tok = sign_hs256_jwt("mallory", secret, 3600).unwrap();

    let (mut alice_ws, _) = connect_async(format!("{base_ws}/ws?token={alice_tok}"))
        .await
        .unwrap();
    let (mut bob_ws, _) = connect_async(format!("{base_ws}/ws?token={bob_tok}"))
        .await
        .unwrap();
    loop {
        let msg = alice_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "presence:update"
            && val["data"]["user_id"] == "bob"
            && val["data"]["online"] == true
        {
            break;
        }
    }

    // 1. connected pair: request is relayed to bob
    alice_ws
        .send(Message::Text(
            serde_json::json!({
                "event": "transfer:request",
                "data": {
                    "transfer_id": "tr-ok-1",
                    "to_user": "bob",
                    "file_name": "notes.txt",
                    "file_size": 64,
                    "route": "direct"
                }
            })
            .to_string(),
        ))
        .await
        .unwrap();

    let bob_msg = loop {
        let msg = bob_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:request" {
            break val;
        }
    };
    assert_eq!(bob_msg["data"]["transfer_id"], "tr-ok-1");
    assert_eq!(bob_msg["data"]["from_user"], "alice");

    // 2. mallory has no connection to alice: the server must refuse
    let (mut mallory_ws, _) = connect_async(format!("{base_ws}/ws?token={mallory_tok}"))
        .await
        .unwrap();
    mallory_ws
        .send(Message::Text(
            serde_json::json!({
                "event": "transfer:request",
                "data": {
                    "transfer_id": "tr-deny-1",
                    "to_user": "alice",
                    "file_name": "spam.exe",
                    "file_size": 100,
                    "route": "direct"
                }
            })
            .to_string(),
        ))
        .await
        .unwrap();

    let reply = loop {
        let msg = mallory_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:status" {
            break val;
        }
    };
    assert_eq!(reply["data"]["state"], "failed");

    // 3. alice blocks bob → the once-valid connection stops relaying
    connections.block("alice", "bob").await.unwrap();
    alice_ws
        .send(Message::Text(
            serde_json::json!({
                "event": "transfer:request",
                "data": {
                    "transfer_id": "tr-deny-2",
                    "to_user": "bob",
                    "file_name": "more.txt",
                    "file_size": 10,
                    "route": "direct"
                }
            })
            .to_string(),
        ))
        .await
        .unwrap();

    let reply = loop {
        let msg = alice_ws.next().await.unwrap().unwrap();
        let val: serde_json::Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
        if val["event"] == "transfer:status" {
            break val;
        }
    };
    assert_eq!(reply["data"]["state"], "failed");
    assert_eq!(reply["data"]["transfer_id"], "tr-deny-2");
}
