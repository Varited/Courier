use courier_server::store::{
    signaling::{InMemorySignalingStore, SignalingStore},
    transfers::{InMemoryTransferRepository, NewTransferRecord, TransferRepository},
};
use courier_transfer::{
    protocol::{RtcSignalPayload, TransferStatusEvent},
    TransferRoute, TransferState,
};

#[tokio::test]
async fn signaling_store_buffers_and_drains_signals_and_tracks_presence() {
    let store = InMemorySignalingStore::new();
    store.set_online("alice", true).await.unwrap();
    assert!(store.is_online("alice").await.unwrap());
    assert!(!store.is_online("bob").await.unwrap());

    store
        .push_rtc_signal(
            "tr-1",
            "bob",
            "alice",
            &RtcSignalPayload::Offer {
                sdp: "v=0\r\noffer".into(),
                attempt: None,
            },
        )
        .await
        .unwrap();

    let drained = store.drain_rtc_signals("tr-1", "bob").await.unwrap();
    assert_eq!(drained.len(), 1);
    assert_eq!(drained[0].from_user, "alice");
    let drained_again = store.drain_rtc_signals("tr-1", "bob").await.unwrap();
    assert!(drained_again.is_empty());

    store.delete_transfer_signals("tr-1").await.unwrap();
    store.set_online("alice", false).await.unwrap();
    assert!(!store.is_online("alice").await.unwrap());
}

#[tokio::test]
async fn transfer_repository_persists_metadata_and_audit_events() {
    let repo = InMemoryTransferRepository::new();
    let created = repo
        .create_transfer(NewTransferRecord {
            transfer_id: "tr-audit-1".into(),
            sender_id: "alice".into(),
            recipient_id: "bob".into(),
            file_name: "spec.pdf".into(),
            file_size: 8192,
            mime_type: Some("application/pdf".into()),
            route: TransferRoute::Direct,
            checksum_sha256: Some("abc123".into()),
        })
        .await
        .unwrap();
    assert_eq!(created.state, TransferState::Pending);

    repo.record_status_event(&TransferStatusEvent {
        transfer_id: "tr-audit-1".into(),
        state: TransferState::Accepted,
        bytes_transferred: 0,
        total_bytes: Some(8192),
        error: None,
        reason: None,
        route: Some(TransferRoute::Relay),
    })
    .await
    .unwrap();

    repo.record_status_event(&TransferStatusEvent {
        transfer_id: "tr-audit-1".into(),
        state: TransferState::Cancelled,
        bytes_transferred: 1024,
        total_bytes: Some(8192),
        error: None,
        reason: Some("aborted".into()),
        route: None,
    })
    .await
    .unwrap();

    let fetched = repo.get_transfer("tr-audit-1").await.unwrap().unwrap();
    assert_eq!(fetched.state, TransferState::Cancelled);
    assert_eq!(fetched.bytes_transferred, 1024);
    assert_eq!(fetched.route, TransferRoute::Relay);

    let events = repo.list_events("tr-audit-1").await.unwrap();
    assert_eq!(events.len(), 3); // pending (created) + accepted + cancelled
    assert_eq!(events[0].state, TransferState::Pending);
    assert_eq!(events[1].state, TransferState::Accepted);
    assert_eq!(events[2].state, TransferState::Cancelled);

    let bob_transfers = repo.list_for_user("bob").await.unwrap();
    assert_eq!(bob_transfers.len(), 1);
}
