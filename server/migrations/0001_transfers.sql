-- Courier transfer metadata and audit log schema (Neon PostgreSQL compatible)

CREATE TABLE IF NOT EXISTS transfers (
    transfer_id       TEXT PRIMARY KEY,
    sender_id         TEXT NOT NULL,
    recipient_id      TEXT NOT NULL,
    file_name         TEXT NOT NULL,
    file_size         BIGINT NOT NULL CHECK (file_size >= 0),
    mime_type         TEXT,
    route             TEXT NOT NULL CHECK (route IN ('direct', 'relay', 'offline')),
    checksum_sha256   TEXT,
    state             TEXT NOT NULL CHECK (
        state IN (
            'pending',
            'accepted',
            'declined',
            'transferring',
            'completed',
            'cancelled',
            'failed',
            'expired'
        )
    ),
    bytes_transferred BIGINT NOT NULL DEFAULT 0 CHECK (bytes_transferred >= 0),
    reason            TEXT,
    error             TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transfers_sender_created
    ON transfers (sender_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transfers_recipient_created
    ON transfers (recipient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS transfer_events (
    id                BIGSERIAL PRIMARY KEY,
    transfer_id       TEXT NOT NULL REFERENCES transfers (transfer_id) ON DELETE CASCADE,
    state             TEXT NOT NULL CHECK (
        state IN (
            'pending',
            'accepted',
            'declined',
            'transferring',
            'completed',
            'cancelled',
            'failed',
            'expired'
        )
    ),
    bytes_transferred BIGINT NOT NULL DEFAULT 0 CHECK (bytes_transferred >= 0),
    reason            TEXT,
    error             TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transfer_events_transfer_id
    ON transfer_events (transfer_id, id ASC);
