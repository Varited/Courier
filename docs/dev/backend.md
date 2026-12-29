# Backend & Signaling (`server/`)

The Courier server is a **Rust / Axum** service backed by **PostgreSQL**, **Redis**, and **S3-compatible object storage**. It coordinates accounts, connections, live presence, WebRTC signaling, and temporary offline payloads—without ever reading unencrypted file bytes.

## Server modules

| File | Responsibility |
|---|---|
| `src/routes/auth.rs` | Registration, email verification (or `DEV_SKIP_EMAIL_VERIFY=true`), 7-day JWT login, logout, and device revocation. |
| `src/routes/connections.rs` | Exact-username lookup (`404` when blocked), connection requests, accept/decline, remove, and block. |
| `src/routes/offline.rs` | Presigned S3 upload/download URLs (`POST /offline`, `POST /offline/:id/complete`, `GET /offline/:id`) with `413` size limit & `410` expiry checks. |
| `src/ws.rs` | Authenticated `/ws` handler fanning out `presence:update`, `transfer:request`, `transfer:response`, `rtc:signal`, and `transfer:status`. |
| `src/ice.rs` | `GET /rtc/ice-servers` returning STUN and time-limited TURN credentials. |
| `src/blob.rs` / `src/offline.rs` | S3-compatible client and 7-day TTL cleanup. |

## Database migrations

Migrations live in `server/migrations/`:
- `0001_transfers.sql` — Transfer records and audit events.
- `0002_accounts.sql` — Users, devices, sessions, connections, and blocks.
- `0003_offline.sql` — Offline payload metadata, `sealed_keys`, and expiry timestamps.

## Security & policy enforcement

Every transfer path enforces `ConnectionPolicy` against the `connections` and `blocks` tables:
- Only **accepted, unblocked** pairs can exchange `transfer:request`, `rtc:signal`, or offline deliveries.
- Blocked users receive `404` on exact-username lookup so blocking reveals no extra information.
- Revoking a device (`DELETE /devices/:id`) kills that device's active sessions immediately.

## Running backend tests

```bash
cargo test -p courier-server
```
