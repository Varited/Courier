//! Offline delivery from both ends: REST for the sealed file, the WebSocket for
//! everything people are told about it.

mod common;

use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::http::StatusCode;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use common::*;
use courier_server::{
    blob::BlobStore,
    build_router_with_state,
    offline::{now_ms, sealed_size, sweep, Offline, KEEP_MS, UPLOAD_GRACE_MS},
};
use courier_transfer::{TransferRoute, TransferState};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::Mutex;
use tokio_tungstenite::{connect_async, tungstenite::Message};

/// Storage that remembers sizes, and can be told to stop answering.
#[derive(Default)]
struct FakeBlobs {
    sizes: Mutex<HashMap<String, u64>>,
    down: std::sync::atomic::AtomicBool,
}

#[async_trait::async_trait]
impl BlobStore for FakeBlobs {
    fn upload_url(&self, key: &str, size: u64) -> String {
        format!("put:{size}:{key}")
    }
    fn download_url(&self, key: &str) -> String {
        format!("get:{key}")
    }
    async fn size(&self, key: &str) -> Result<Option<u64>, String> {
        Ok(self.sizes.lock().await.get(key).copied())
    }
    async fn delete(&self, key: &str) -> Result<(), String> {
        if self.down.load(std::sync::atomic::Ordering::Relaxed) {
            return Err("down".into());
        }
        self.sizes.lock().await.remove(key);
        Ok(())
    }
}

impl FakeBlobs {
    /// What a client does with the URL it was given.
    async fn upload(&self, url: &str, size: u64) {
        let key = url.splitn(3, ':').nth(2).unwrap();
        self.sizes.lock().await.insert(key.to_string(), size);
    }
    async fn count(&self) -> usize {
        self.sizes.lock().await.len()
    }
}

const SIZE: u64 = 3 * 1024 * 1024 + 5;

struct World {
    stack: TestStack,
    blobs: Arc<FakeBlobs>,
    url: String,
    alice: (String, String),
    bob: (String, String),
    bob_key: String,
}

fn public_key(fill: u8) -> String {
    let mut point = [fill; 65];
    point[0] = 4;
    STANDARD.encode(point)
}

/// Alice and Bob are connected, and Bob has opened Courier once.
async fn world() -> World {
    let blobs = Arc::new(FakeBlobs::default());
    let stack = test_stack_offline(Offline {
        blobs: Some(blobs.clone()),
        max_file_bytes: 10 * 1024 * 1024,
        ..Offline::default()
    });
    let alice = signup(&stack, "alice@example.com", "alice", "correct horse").await;
    let bob = signup(&stack, "bob@example.com", "bob", "correct horse").await;
    connect(&stack, &alice.1, &bob.1, "bob").await;
    let (status, body) = put_json(
        &stack.app,
        "/api/v1/device-keys",
        json!({ "public_key": public_key(7) }),
        Some(&bob.1),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let app = build_router_with_state(stack.state.clone());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    World {
        stack,
        blobs,
        url,
        alice,
        bob,
        bob_key: body["key_id"].as_str().unwrap().to_string(),
    }
}

async fn connect(stack: &TestStack, from: &str, to: &str, username: &str) {
    let (_, body) = post_json(
        &stack.app,
        "/api/v1/connections/request",
        json!({ "username": username }),
        Some(from),
    )
    .await;
    let id = body["connection"]["id"].as_str().unwrap();
    let (status, _) = post_json(
        &stack.app,
        &format!("/api/v1/connections/{id}/respond"),
        json!({ "accept": true }),
        Some(to),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

impl World {
    fn request(&self, id: &str) -> Value {
        json!({
            "transfer_id": id,
            "to_user": self.bob.0,
            "file_name": "holiday.zip",
            "file_size": SIZE,
            "mime_type": "application/zip",
            "sealed_size": sealed_size(SIZE),
            "sealed_keys": [{
                "key_id": self.bob_key,
                "ephemeral_key": public_key(9),
                "wrapped_key": STANDARD.encode([1u8; 48]),
            }],
        })
    }

    async fn post(&self, path: &str, body: Value, who: &str) -> (StatusCode, Value) {
        post_json(&self.stack.app, &format!("/api/v1{path}"), body, Some(who)).await
    }

    async fn get(&self, path: &str, who: &str) -> (StatusCode, Value) {
        get_json(&self.stack.app, &format!("/api/v1{path}"), Some(who)).await
    }

    /// Alice leaves a file for Bob, all the way to being ready.
    async fn leave_file(&self, id: &str) {
        let (status, body) = self.post("/offline", self.request(id), &self.alice.1).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        self.blobs
            .upload(body["upload_url"].as_str().unwrap(), sealed_size(SIZE))
            .await;
        let (status, body) = self
            .post(&format!("/offline/{id}/complete"), json!({}), &self.alice.1)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    async fn socket(&self, token: &str) -> Socket {
        let (ws, _) = connect_async(format!("{}?token={token}", self.url)).await.unwrap();
        Socket(ws)
    }

    async fn state_of(&self, id: &str) -> TransferState {
        let record = self.stack.state.transfers.get_transfer(id).await.unwrap();
        record.unwrap().state
    }
}

struct Socket(
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
);

impl Socket {
    async fn send(&mut self, event: &str, data: Value) {
        let text = json!({ "event": event, "data": data }).to_string();
        self.0.send(Message::Text(text)).await.unwrap();
    }

    /// The next event of this kind.
    async fn next(&mut self, event: &str) -> Value {
        let wait = async {
            loop {
                if let Message::Text(text) = self.0.next().await.unwrap().unwrap() {
                    let value: Value = serde_json::from_str(&text).unwrap();
                    if value["event"] == event {
                        return value["data"].clone();
                    }
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(5), wait)
            .await
            .unwrap_or_else(|_| panic!("never heard {event}"))
    }

    /// Whether an event of this kind is already on its way.
    async fn hears(&mut self, event: &str) -> bool {
        let wait = async {
            while let Some(Ok(message)) = self.0.next().await {
                if let Message::Text(text) = message {
                    if serde_json::from_str::<Value>(&text).unwrap()["event"] == event {
                        return true;
                    }
                }
            }
            false
        };
        tokio::time::timeout(Duration::from_millis(250), wait)
            .await
            .unwrap_or(false)
    }
}

#[tokio::test]
async fn a_file_waits_and_is_delivered_when_they_come_back() {
    let world = world().await;
    let mut alice = world.socket(&world.alice.1).await;
    alice
        .send(
            "transfer:request",
            json!({ "transfer_id": "t1", "to_user": world.bob.0, "file_name": "holiday.zip",
                    "file_size": SIZE, "route": "direct" }),
        )
        .await;
    let answer = alice.next("transfer:response").await;
    assert_eq!(answer["reason"], "offline");

    // The same transfer carries on through storage.
    world.leave_file("t1").await;
    assert_eq!(world.state_of("t1").await, TransferState::Pending);

    let mut bob = world.socket(&world.bob.1).await;
    let offer = bob.next("transfer:request").await;
    assert_eq!(offer["transfer_id"], "t1");
    assert_eq!(offer["route"], "offline");
    assert_eq!(offer["from_user"], world.alice.0);
    assert_eq!(offer["file_name"], "holiday.zip");

    bob.send("transfer:response", json!({ "transfer_id": "t1", "accepted": true })).await;
    assert_eq!(alice.next("transfer:response").await["accepted"], true);
    let (status, body) = world.get("/offline/t1", &world.bob.1).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["download_url"].as_str().unwrap().starts_with("get:offline/"));
    assert_eq!(body["sealed_keys"][0]["key_id"], world.bob_key);

    for state in ["transferring", "completed"] {
        bob.send(
            "transfer:status",
            json!({ "transfer_id": "t1", "state": state, "bytes_transferred": SIZE }),
        )
        .await;
        assert_eq!(alice.next("transfer:status").await["state"], state);
    }
    let record = world.stack.state.transfers.get_transfer("t1").await.unwrap().unwrap();
    assert_eq!((record.state, record.route), (TransferState::Completed, TransferRoute::Offline));
    assert_eq!(world.blobs.count().await, 0, "delivered files are not kept");
}

#[tokio::test]
async fn someone_already_online_is_told_as_soon_as_the_upload_is_done() {
    let world = world().await;
    let mut bob = world.socket(&world.bob.1).await;
    world.post("/offline", world.request("t1"), &world.alice.1).await;
    assert!(!bob.hears("transfer:request").await, "nothing to fetch yet");
    let (status, _) = world.post("/offline/t1/complete", json!({}), &world.alice.1).await;
    assert_eq!(status, StatusCode::CONFLICT, "nothing was uploaded");

    world.leave_file("t2").await;
    assert_eq!(bob.next("transfer:request").await["transfer_id"], "t2");
}

#[tokio::test]
async fn a_download_that_broke_off_is_offered_again_and_can_be_accepted_again() {
    let world = world().await;
    world.leave_file("t1").await;
    let accept = json!({ "transfer_id": "t1", "accepted": true });
    let mut bob = world.socket(&world.bob.1).await;
    bob.next("transfer:request").await;
    bob.send("transfer:response", accept.clone()).await;
    bob.next("transfer:response").await;
    drop(bob);

    let mut bob = world.socket(&world.bob.1).await;
    assert_eq!(bob.next("transfer:request").await["transfer_id"], "t1");
    bob.send("transfer:response", accept).await;
    assert!(!bob.hears("transfer:status").await, "accepting twice is no error");
    let (status, _) = world.get("/offline/t1", &world.bob.1).await;
    assert_eq!(status, StatusCode::OK);

    // The second time, no also counts.
    bob.send("transfer:response", json!({ "transfer_id": "t1", "accepted": false })).await;
    let mut alice = world.socket(&world.alice.1).await;
    let _ = alice.hears("transfer:status").await;
    assert_eq!(world.state_of("t1").await, TransferState::Cancelled);
    assert_eq!(world.blobs.count().await, 0);
}

#[tokio::test]
async fn declining_or_taking_it_back_deletes_the_file() {
    let world = world().await;
    world.leave_file("no").await;
    world.leave_file("back").await;
    assert_eq!(world.blobs.count().await, 2);
    let mut bob = world.socket(&world.bob.1).await;
    let mut alice = world.socket(&world.alice.1).await;

    bob.send("transfer:response", json!({ "transfer_id": "no", "accepted": false })).await;
    assert_eq!(alice.next("transfer:response").await["accepted"], false);
    alice
        .send(
            "transfer:status",
            json!({ "transfer_id": "back", "state": "cancelled", "bytes_transferred": 0 }),
        )
        .await;
    assert_eq!(bob.next("transfer:status").await["state"], "cancelled");
    assert_eq!(world.blobs.count().await, 0);
    assert_eq!(world.state_of("no").await, TransferState::Declined);
    let (status, _) = world.get("/offline/back", &world.bob.1).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn only_the_two_people_may_touch_it_and_each_only_their_side() {
    let world = world().await;
    let eve = signup(&world.stack, "eve@example.com", "eve", "correct horse").await;

    let (status, _) = world.get(&format!("/users/{}/device-keys", world.bob.0), &eve.1).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = world
        .get(&format!("/users/{}/device-keys", world.bob.0), &world.alice.1)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["keys"][0]["public_key"], public_key(7));
    let (status, _) = world.post("/offline", world.request("t0"), &eve.1).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    world.leave_file("t1").await;
    let codes = [
        (world.get("/offline/t1", &eve.1).await.0, StatusCode::NOT_FOUND),
        (world.get("/offline/t1", &world.alice.1).await.0, StatusCode::FORBIDDEN),
        (
            world.post("/offline/t1/complete", json!({}), &world.bob.1).await.0,
            StatusCode::FORBIDDEN,
        ),
        (
            get_json(&world.stack.app, "/api/v1/offline/t1", None).await.0,
            StatusCode::UNAUTHORIZED,
        ),
        // Nobody can take over a transfer by reusing its id.
        (
            world.post("/offline", world.request("t1"), &world.alice.1).await.0,
            StatusCode::CONFLICT,
        ),
    ];
    for (got, wanted) in codes {
        assert_eq!(got, wanted);
    }

    // The sender cannot say it arrived.
    let mut alice = world.socket(&world.alice.1).await;
    let mut bob = world.socket(&world.bob.1).await;
    bob.send("transfer:response", json!({ "transfer_id": "t1", "accepted": true })).await;
    alice.next("transfer:response").await;
    for state in ["transferring", "completed"] {
        alice
            .send("transfer:status", json!({ "transfer_id": "t1", "state": state, "bytes_transferred": 0 }))
            .await;
    }
    assert_eq!(alice.next("transfer:status").await["state"], "failed");
    assert_eq!(world.state_of("t1").await, TransferState::Transferring);
    assert_eq!(world.blobs.count().await, 1);
}

#[tokio::test]
async fn blocking_someone_stops_their_waiting_files() {
    let world = world().await;
    world.leave_file("t1").await;
    let (_, lists) = world.get("/connections", &world.bob.1).await;
    let id = lists["connections"][0]["id"].as_str().unwrap();
    world.post(&format!("/connections/{id}/block"), json!({}), &world.bob.1).await;

    let mut bob = world.socket(&world.bob.1).await;
    assert!(!bob.hears("transfer:request").await);
    let (status, _) = world.get("/offline/t1", &world.bob.1).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn turns_away_what_does_not_add_up() {
    let world = world().await;
    let with = |field: &str, value: Value| {
        let mut body = world.request("t1");
        body[field] = value;
        body
    };
    let big = 11 * 1024 * 1024u64;
    let mut too_big = with("file_size", json!(big));
    too_big["sealed_size"] = json!(sealed_size(big));
    let mut stranger = world.request("t1");
    stranger["sealed_keys"][0]["key_id"] = json!("0000");
    let mut short = world.request("t1");
    short["sealed_keys"][0]["wrapped_key"] = json!(STANDARD.encode([1u8; 47]));
    let cases = [
        (with("sealed_size", json!(SIZE)), StatusCode::BAD_REQUEST),
        (with("transfer_id", json!("../../etc")), StatusCode::BAD_REQUEST),
        (with("sealed_keys", json!([])), StatusCode::BAD_REQUEST),
        (short, StatusCode::BAD_REQUEST),
        (too_big, StatusCode::PAYLOAD_TOO_LARGE),
        (stranger, StatusCode::CONFLICT),
    ];
    for (body, wanted) in cases {
        let (status, answer) = world.post("/offline", body, &world.alice.1).await;
        assert_eq!(status, wanted, "{answer}");
    }
    let (status, _) = put_json(
        &world.stack.app,
        "/api/v1/device-keys",
        json!({ "public_key": "AAAA" }),
        Some(&world.bob.1),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let plain = test_stack_dev_skip();
    let ann = signup(&plain, "ann@example.com", "ann", "correct horse").await;
    let (status, _) =
        post_json(&plain.app, "/api/v1/offline", world.request("t1"), Some(&ann.1)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn after_seven_days_it_expires_and_both_hear_of_it() {
    let world = world().await;
    let mut alice = world.socket(&world.alice.1).await;
    world.leave_file("t1").await;
    let state = &world.stack.state;

    sweep(state, now_ms() + KEEP_MS - 60_000).await.unwrap();
    assert_eq!(world.state_of("t1").await, TransferState::Pending, "a minute left");

    // Storage is down, so the file has to go at the next sweep instead.
    world.blobs.down.store(true, std::sync::atomic::Ordering::Relaxed);
    sweep(state, now_ms() + KEEP_MS).await.unwrap();
    assert_eq!(alice.next("transfer:status").await["state"], "expired");
    assert_eq!(world.state_of("t1").await, TransferState::Expired);
    assert_eq!(world.blobs.count().await, 1);
    let (status, _) = world.get("/offline/t1", &world.bob.1).await;
    assert_eq!(status, StatusCode::GONE);

    world.blobs.down.store(false, std::sync::atomic::Ordering::Relaxed);
    sweep(state, now_ms()).await.unwrap();
    assert_eq!(world.blobs.count().await, 0);
    assert!(!alice.hears("transfer:status").await, "expiry is announced once");
}

#[tokio::test]
async fn an_upload_nobody_finished_is_cleared_up() {
    let world = world().await;
    let (_, body) = world.post("/offline", world.request("t1"), &world.alice.1).await;
    world.blobs.upload(body["upload_url"].as_str().unwrap(), 12).await;
    sweep(&world.stack.state, now_ms() + UPLOAD_GRACE_MS).await.unwrap();
    assert_eq!(world.blobs.count().await, 0);
    assert_eq!(world.state_of("t1").await, TransferState::Expired);
}

#[tokio::test]
async fn revoking_a_device_removes_its_key() {
    let world = world().await;
    let (_, devices) = world.get("/devices", &world.bob.1).await;
    let id = devices["devices"][0]["id"].as_str().unwrap();
    delete_json(&world.stack.app, &format!("/api/v1/devices/{id}"), Some(&world.bob.1)).await;
    let (_, body) = world
        .get(&format!("/users/{}/device-keys", world.bob.0), &world.alice.1)
        .await;
    assert_eq!(body["keys"], json!([]));
}

#[tokio::test]
async fn whoever_connects_hears_who_is_online_already() {
    let world = world().await;
    let eve = signup(&world.stack, "eve@example.com", "eve", "correct horse").await;
    let mut alice = world.socket(&world.alice.1).await;
    let update = alice.next("presence:update").await;
    assert_eq!(update, json!({ "user_id": world.bob.0, "online": false }));
    let mut bob = world.socket(&world.bob.1).await;
    let update = bob.next("presence:update").await;
    assert_eq!(update, json!({ "user_id": world.alice.0, "online": true }));
    let mut eve = world.socket(&eve.1).await;
    assert!(!eve.hears("presence:update").await, "strangers hear nothing");
}

#[tokio::test]
async fn the_sender_reports_the_real_route_of_a_live_transfer() {
    let world = world().await;
    let mut alice = world.socket(&world.alice.1).await;
    let mut bob = world.socket(&world.bob.1).await;
    while alice.next("presence:update").await["online"] != true {}
    alice
        .send(
            "transfer:request",
            json!({ "transfer_id": "t1", "to_user": world.bob.0, "file_name": "a", "file_size": 4,
                    "route": "direct" }),
        )
        .await;
    bob.next("transfer:request").await;
    bob.send("transfer:response", json!({ "transfer_id": "t1", "accepted": true })).await;
    // Bob's other windows hear the answer too.
    assert_eq!(bob.next("transfer:response").await["accepted"], true);
    alice.next("transfer:response").await;
    alice
        .send(
            "transfer:status",
            json!({ "transfer_id": "t1", "state": "transferring", "bytes_transferred": 0, "route": "relay" }),
        )
        .await;
    assert_eq!(bob.next("transfer:status").await["route"], "relay");
    let record = world.stack.state.transfers.get_transfer("t1").await.unwrap().unwrap();
    assert_eq!(record.route, TransferRoute::Relay);
}
