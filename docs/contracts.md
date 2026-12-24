# Courier — Shared Contracts

Agreed interfaces across all 4 team members. Update this file before changing any cross-module boundary.

---

## 1. Tauri IPC Contract (`src-tauri/` ↔ `src/` via `src/lib/platform.ts`)

| Command | Args | Returns | Owner |
|---|---|---|---|
| `get_app_info` | — | `{ name: string; version: string }` | Member 1 |
| `get_platform` | — | `"macos" \| "windows" \| "linux"` | Member 1 |
| `get_shell_info` | — | `ShellInfo` (below) | Member 1 |
| `toggle_main_window` | — | `void` | Member 1 |
| `open_welcome` | — | `void`. Opens the first run's see-through `welcome` window over the pill's screen, or focuses it | Member 1 |
| `close_welcome` | — | `void`. Ends the first run and shows the main window | Member 1 |
| `pill_spot` | — | `{ x: number; y: number }`: middle of the resting pill, in the `welcome` window's logical pixels | Member 1 |
| `drag_pill` | — | `void`. Starts an OS drag of the pill window | Member 1 |
| `get_pill_position` | — | `{ x: number; y: number } \| null` | Member 1 |
| `set_pill_position` | `{ x: number; y: number }` | `{ x: number; y: number }` | Member 1 |
| `resize_pill` | `{ width: number; height: number }` in logical pixels | `void` — grows away from the screen edge it is near, and closes back to the same spot | Member 1 |
| `shape_pill_glass` | `{ width: number; height: number; radius: number; durationMs: number }` | `void` — morphs the native glass behind the pill (Mac only, otherwise does nothing) | Member 1 |
| `set_app_theme` | `{ theme: "light" \| "dark" \| "system" }` | `void` | Member 1 |
| `notify` | `{ title: string; body: string }` | `void` | Member 1 |
| `get_launch_at_login` / `set_launch_at_login` | — / `{ enabled: boolean }` | `boolean` / `void` | Member 1 |
| `save_received_file` | raw bytes, with the name percent-encoded in the `x-file-name` header | `string` — path in Downloads; never replaces an existing file | Member 1 |
| `open_file_location` | `{ path: string }` | `void` | Member 1 |
| `get_file_meta` | `{ path: string }` | `{ path: string; name: string; size: number }`; fails for folders | Member 1 |
| `read_dropped_file` | `{ path: string; start: number; end: number }` | `ArrayBuffer`; only for files dropped on Courier since it started | Member 1 |

`ShellInfo` tells the UI what it is drawn on:
```ts
{
  os: string;
  material: "liquid-glass" | "vibrancy" | "mica" | "none"; // behind the main window
  seeThrough: boolean; // false on Linux without a compositor, where see-through comes out black
  pill: {
    style: "notch" | "glass" | "taskbar" | "floating";
    notchWidth: number; notchHeight: number; // logical pixels, 0 without a notch
    dockHeight: number; // taskbar thickness in logical pixels, 0 off a taskbar
    anchor: "top" | "bottom"; side: "left" | "center" | "right"; // where it grows from
  };
}
```

Events:
- `shell:changed` → `ShellInfo`, when the pill moves or the screens change.
- `main:shown` → sent to the main window just before it appears, so it can animate in.
- `welcome:closed` → when the first run's window goes, however it was closed.
- `courier:sync` → sent between the pill and main windows by `platform.ts` to share the session and theme.

File drops: the UI always handles DOM `drop` events. On macOS and Windows the webview sends them (`dragDropEnabled: false`). On Linux WebKitGTK withholds the files, so the shell catches the drop (`dragDropEnabled: true`) and `bridgeNativeDrops()` replays it as DOM events.

---

## 2. REST & WebSocket Schema (`server/` ↔ `src/` & `transfer/`)

### REST Endpoints (Base: `/api/v1`)
- `GET /health` → `200 { status: "ok", service: "courier-server" }` *(also served at root `/health`)*
- `POST /auth/register` → `201 { email, username, password }` → `201 { user, verification_sent, dev_token? }`
- `POST /auth/verify` → `{ email, token }` → `200 { user }` *(email verification; skipped when `DEV_SKIP_EMAIL_VERIFY=true`)*
- `POST /auth/login` → `{ email, password, device_name? }` → `200 { token, user, device, expires_at_ms }` *(7-day JWT bound to a server-side session)*
- `POST /auth/logout` → revokes the presented session token
- `GET /devices` → `200 { devices: Device[] }` *(authenticated)*
- `DELETE /devices/:id` → `200 { revoked: true }` *(owner only; also kills that device's sessions)*
- `GET /users/lookup?username=<exact>` → exact username match only *(404 when blocked either direction)*
- `GET /connections` → `200 { connections, incoming, outgoing }` *(each item includes `peer_id` + `peer_username`)*
- `POST /connections/request` → `{ username }` → `201 { connection }`
- `POST /connections/:id/respond` → `{ accept: boolean }` → `200 { connection }` *(recipient only)*
- `POST /connections/:id/block` → blocks the other participant server-side *(dissolves the connection)*
- `DELETE /connections/:id` → `200 { removed: true }` *(either participant)*
- `GET /rtc/ice-servers` → `200 { ice_servers: [{ urls: string | string[], username?: string, credential?: string }], ttl_seconds?: number }` *(requires auth)*
- `GET /transfers` → `200 { transfers: TransferRecord[] }` *(authenticated user's sent/received transfers)*
- `GET /transfers/:id` → `200 { transfer: TransferRecord, events: TransferAuditEvent[] }` *(participant only)*

**Server-side enforcement:** every transfer path checks `ConnectionPolicy` against the `connections`/`blocks` tables — only **accepted, unblocked** pairs may exchange `transfer:request` / `rtc:signal`. Errors: `400` validation, `401` bad/absent credentials, `403` not-verified/wrong-party, `404` unknown or hidden, `409` conflict.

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
