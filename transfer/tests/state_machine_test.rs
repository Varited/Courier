use courier_transfer::{TransferRoute, TransferState};

#[test]
fn valid_transfer_lifecycle_transitions_succeed() {
    assert!(TransferState::Pending.can_transition_to(TransferState::Accepted));
    assert!(TransferState::Accepted.can_transition_to(TransferState::Transferring));
    assert!(TransferState::Transferring.can_transition_to(TransferState::Completed));
    assert!(TransferState::Transferring.can_transition_to(TransferState::Cancelled));
    assert!(TransferState::Pending.can_transition_to(TransferState::Expired));
    assert!(TransferState::Pending.can_transition_to(TransferState::Failed));
}

#[test]
fn invalid_transfer_transitions_are_rejected() {
    assert!(!TransferState::Completed.can_transition_to(TransferState::Transferring));
    assert!(!TransferState::Declined.can_transition_to(TransferState::Accepted));
    assert!(!TransferState::Pending.can_transition_to(TransferState::Completed));
}

#[test]
fn route_selection_prefers_direct_then_relay_then_offline() {
    assert_eq!(
        TransferRoute::select(true, true, true),
        TransferRoute::Direct
    );
    assert_eq!(
        TransferRoute::select(true, false, true),
        TransferRoute::Relay
    );
    assert_eq!(
        TransferRoute::select(false, false, false),
        TransferRoute::Offline
    );
}
