use courier_transfer::{
    chunking::{chunk_count, normalize_chunk_size, DEFAULT_CHUNK_SIZE, MAX_CHUNK_SIZE, MIN_CHUNK_SIZE},
    progress::ProgressTracker,
    protocol::{
        DeclineReason, RtcSignalEvent, RtcSignalPayload, SignalingEvent, TransferRequestEvent,
        TransferResponseEvent, TransferStatusEvent,
    },
    session::{TransferDirection, TransferSession, TransferSessionError},
    TransferRoute, TransferState,
};

#[test]
fn chunk_size_bounds_and_counts_match_contract() {
    assert_eq!(MIN_CHUNK_SIZE, 16 * 1024);
    assert_eq!(MAX_CHUNK_SIZE, 64 * 1024);
    assert_eq!(DEFAULT_CHUNK_SIZE, 16 * 1024);
    assert_eq!(normalize_chunk_size(128), MIN_CHUNK_SIZE);
    assert_eq!(normalize_chunk_size(1024 * 1024), MAX_CHUNK_SIZE);
    assert_eq!(normalize_chunk_size(32 * 1024), 32 * 1024);

    assert_eq!(chunk_count(0, MIN_CHUNK_SIZE), 0);
    assert_eq!(chunk_count(1, MIN_CHUNK_SIZE), 1);
    assert_eq!(chunk_count(MIN_CHUNK_SIZE as u64, MIN_CHUNK_SIZE), 1);
    assert_eq!(chunk_count(MIN_CHUNK_SIZE as u64 + 1, MIN_CHUNK_SIZE), 2);
}

#[test]
fn progress_tracker_calculates_percentage_speed_and_eta() {
    let mut tracker = ProgressTracker::new("tr-1", 1000, 0);
    let initial = tracker.update(0, 0);
    assert_eq!(initial.percentage, 0.0);
    assert_eq!(initial.speed_bps, 0.0);
    assert_eq!(initial.eta_seconds, None);

    let mid = tracker.update(250, 2000);
    assert_eq!(mid.percentage, 25.0);
    assert!((mid.speed_bps - 125.0).abs() < f64::EPSILON);
    assert_eq!(mid.eta_seconds, Some(6.0));

    let done = tracker.update(1000, 8000);
    assert_eq!(done.percentage, 100.0);
    assert_eq!(done.eta_seconds, Some(0.0));
}

#[test]
fn transfer_session_enforces_transitions_and_cancel_from_active_states() {
    let mut session = TransferSession::new(
        "tr-session-1",
        TransferDirection::Outgoing,
        "bob",
        "archive.zip",
        4096,
        Some("application/zip".into()),
        TransferRoute::Direct,
        None,
        1000,
    );

    assert_eq!(session.state(), TransferState::Pending);
    assert_eq!(
        session.transition(TransferState::Completed, 1100, None, None),
        Err(TransferSessionError::InvalidTransition {
            from: TransferState::Pending,
            to: TransferState::Completed,
        })
    );

    session
        .transition(TransferState::Accepted, 1200, None, None)
        .unwrap();
    session
        .transition(TransferState::Transferring, 1300, None, None)
        .unwrap();
    session
        .transition(TransferState::Cancelled, 1400, Some("user aborted".into()), None)
        .unwrap();
    assert_eq!(session.state(), TransferState::Cancelled);
    assert_eq!(session.reason(), Some("user aborted"));
    assert_eq!(session.updated_at_ms(), 1400);
}

#[test]
fn signaling_events_round_trip_with_contract_json_names() {
    let req = SignalingEvent::TransferRequest(TransferRequestEvent {
        transfer_id: "tr-1".into(),
        from_user: Some("alice".into()),
        to_user: Some("bob".into()),
        file_name: "notes.txt".into(),
        file_size: 42,
        route: TransferRoute::Direct,
        mime_type: Some("text/plain".into()),
        checksum_sha256: Some("abc".into()),
    });
    let json = serde_json::to_value(&req).unwrap();
    assert_eq!(json["event"], "transfer:request");
    assert_eq!(json["data"]["transfer_id"], "tr-1");
    assert_eq!(json["data"]["route"], "direct");

    let resp = SignalingEvent::TransferResponse(TransferResponseEvent {
        transfer_id: "tr-1".into(),
        accepted: false,
        reason: Some(DeclineReason::Offline),
    });
    let resp_json = serde_json::to_value(&resp).unwrap();
    assert_eq!(resp_json["event"], "transfer:response");
    assert_eq!(resp_json["data"]["reason"], "offline");

    let sig = SignalingEvent::RtcSignal(RtcSignalEvent {
        transfer_id: "tr-1".into(),
        from_user: Some("alice".into()),
        to_user: Some("bob".into()),
        payload: RtcSignalPayload::Offer {
            sdp: "v=0\r\n".into(),
            attempt: None,
        },
    });
    let sig_json = serde_json::to_value(&sig).unwrap();
    assert_eq!(sig_json["event"], "rtc:signal");
    assert_eq!(sig_json["data"]["payload"]["type"], "offer");

    let status = SignalingEvent::TransferStatus(TransferStatusEvent {
        transfer_id: "tr-1".into(),
        state: TransferState::Cancelled,
        bytes_transferred: 12,
        total_bytes: Some(42),
        error: None,
        reason: Some("abort".into()),
        route: None,
    });
    let status_json = serde_json::to_value(&status).unwrap();
    assert_eq!(status_json["event"], "transfer:status");
    assert_eq!(status_json["data"]["state"], "cancelled");
}

#[test]
fn the_relay_retry_and_the_real_route_survive_the_wire() {
    let offer = r#"{"event":"rtc:signal","data":{"transfer_id":"t","payload":{"type":"offer","sdp":"v=0","attempt":2}}}"#;
    let event: SignalingEvent = serde_json::from_str(offer).unwrap();
    assert_eq!(serde_json::to_string(&event).unwrap(), offer);

    let status = r#"{"event":"transfer:status","data":{"transfer_id":"t","state":"transferring","bytes_transferred":0,"route":"relay"}}"#;
    let event: SignalingEvent = serde_json::from_str(status).unwrap();
    assert_eq!(serde_json::to_string(&event).unwrap(), status);

    // Older apps send neither.
    let plain = r#"{"event":"rtc:signal","data":{"transfer_id":"t","payload":{"type":"answer","sdp":"v=0"}}}"#;
    let event: SignalingEvent = serde_json::from_str(plain).unwrap();
    assert_eq!(serde_json::to_string(&event).unwrap(), plain);
}
