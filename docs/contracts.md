# Courier — Shared Contracts

Agreed interfaces across all 4 team members. Update this file before changing any cross-module boundary.

---

## 1. Tauri IPC Contract (`src-tauri/` ↔ `src/` via `src/lib/platform.ts`)

| Command | Args | Returns | Owner |
|---|---|---|---|
| `get_app_info` | — | `{ name: string; version: string }` | Member 1 |
| `get_platform` | — | `"macos" \| "windows" \| "linux"` | Member 1 |
| `toggle_main_window` | — | `void` | Member 1 |
| `get_pill_position` | — | `{ x: number; y: number } \| null` | Member 1 |
| `set_pill_position` | `{ x: number; y: number }` | `{ x: number; y: number }` | Member 1 |
| `resize_pill` | `{ width: number; height: number }` | `void` | Member 1 |
| `open_file_location` | `{ path: string }` | `void` | Member 1 |
| `get_file_meta` | `{ path: string }` | `{ path: string; name: string; size: number }` | Member 1 |

Events emitted to frontend:
- `pill:file-dropped` → `{ paths: string[] }`
- Native drag-drop is also available through the pill window `onDragDropEvent` listener. Browser mode uses HTML5 drop instead.

---

## 2. REST & WebSocket Schema (`server/` ↔ `src/` & `transfer/`)

### REST Endpoints (Base: `/api/v1`)
- `GET /health` → `200 { status: "ok", service: "courier-server" }` *(also served at root `/health`)*
- `POST /auth/register` → `{ email, username, password }`
- `POST /auth/login` → `{ email, password, device_name }`
- `GET /users/lookup?username=<exact>` → exact username match only
- `POST /connections/request` → `{ username }`
- `POST /connections/:id/respond` → `{ accept: boolean }`
- `POST /connections/:id/block` → blocks user server-side
- `GET /rtc/ice-servers` → `200 { ice_servers: [{ urls: string | string[], username?: string, credential?: string }], ttl_seconds?: number }` *(requires auth)*
- `GET /transfers` → `200 { transfers: TransferRecord[] }` *(authenticated user's sent/received transfers)*
- `GET /transfers/:id` → `200 { transfer: TransferRecord, events: TransferAuditEvent[] }` *(participant only)*

### WebSocket Events (`/ws`)
Authenticate with `Authorization: Bearer <jwt>` header (or `?token=<jwt>` query param for browser WebSocket APIs). All transfer messages enforce sender/recipient connection & block checks server-side.

- `presence:update` → `{ user_id, online: boolean }`
- `transfer:request` → `{ transfer_id, from_user, to_user?, file_name, file_size, route, mime_type?, checksum_sha256? }`
- `transfer:response` → `{ transfer_id, accepted: boolean, reason?: "declined" | "busy" | "offline" }`
- `rtc:signal` → `{ transfer_id, from_user, to_user?, payload }` (SDP Offer/Answer or ICE candidate)
- `transfer:status` → `{ transfer_id, state, bytes_transferred, total_bytes?, error?, reason? }` *(cancellation uses `state: "cancelled"`)*

*(Client-to-server `transfer:request` omits `from_user` or lets the server overwrite it from the authenticated session; server populates `from_user` on fan-out.)*

### DataChannel Wire Framing (Direct P2P)
Ordered binary `RTCDataChannel` (`courier-transfer`, `binaryType = "arraybuffer"`), chunk size `16 KiB`–`64 KiB` (default `16 KiB`):
- JSON meta frame: `{ type: "meta", transferId, name, size, mimeType, totalChunks, chunkSize, checksumSha256? }`
- Binary chunk frame: `[4-byte uint32 BE chunkIndex][raw chunk bytes]`
- JSON EOF frame: `{ type: "eof", transferId, totalChunks, totalBytes, checksumSha256? }`
- JSON ack frame (receiver → sender): `{ type: "ack", transferId, ok: boolean, checksumSha256?, error? }`

---

## 3. Transfer State Machine (`transfer/` ↔ `src/`)

Valid states:
`pending | accepted | declined | transferring | completed | cancelled | failed | expired`

Valid transitions:
- `pending` → `accepted | declined | expired | cancelled`
- `accepted` → `transferring | cancelled | failed`
- `transferring` → `completed | cancelled | failed`

Client-side sub-state during `accepted` (does not alter wire `TransferState`):
`ConnectionPhase = "idle" | "negotiating" | "connecting" | "open" | "closing" | "closed"`
