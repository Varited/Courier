-- Files waiting in S3 for someone who was offline, and the public keys they are sealed for

CREATE TABLE IF NOT EXISTS device_keys (
    user_id      TEXT NOT NULL,
    key_id       TEXT NOT NULL,
    device_id    TEXT NOT NULL,
    public_key   TEXT NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, key_id)
);

CREATE TABLE IF NOT EXISTS offline_files (
    transfer_id  TEXT PRIMARY KEY REFERENCES transfers (transfer_id) ON DELETE CASCADE,
    recipient_id TEXT NOT NULL,
    object_key   TEXT NOT NULL,
    sealed_size  BIGINT NOT NULL CHECK (sealed_size > 0),
    sealed_keys  TEXT NOT NULL,
    ready        BOOLEAN NOT NULL DEFAULT FALSE,
    sweep_at     TIMESTAMPTZ NOT NULL,
    expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_offline_files_recipient
    ON offline_files (recipient_id) WHERE ready;

CREATE INDEX IF NOT EXISTS idx_offline_files_sweep
    ON offline_files (sweep_at);
