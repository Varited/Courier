# Courier — Shared Contracts

Agreed interfaces across all 4 team members. Update this file before changing any cross-module boundary.

---

## 1. Tauri IPC Contract (`src-tauri/` ↔ `src/` via `src/lib/platform.ts`)

| Command | Args | Returns | Owner |
|---|---|---|---|
| `get_app_info` | — | `{ name: string; version: string }` | Member 1 |
| `get_platform` | — | `"macos" \| "windows" \| "linux" \| "android"` | Member 1 |
| `get_shell_info` | — | `ShellInfo` (below) | Member 1 |
| `toggle_main_window` | — | `void` | Member 1 |
| `open_welcome` | — | `void`. Opens the first run's see-through `welcome` window over the pill's screen, or focuses it | Member 1 |
| `close_welcome` | — | `void`. Ends the first run and shows the main window | Member 1 |
| `pill_spot` | — | `{ x: number; y: number }`: middle of the resting pill, in the `welcome` window's logical pixels | Member 1 |
| `drag_pill` | — | `void`. Starts an OS drag of the pill window | Member 1 |
| `lift_pill` | — | `void`. Takes the pill off the Windows taskbar and leaves it just above; otherwise does nothing | Member 1 |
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
| `check_for_update` | — | `UpdateInfo \| null` (latest GitHub Release if newer SemVer than current app) | Member 1 |
| `install_update` | `{ update: UpdateInfo }` | `void` (downloads, verifies SHA-256, replaces install in place, relaunches) | Member 1 |

`ShellInfo` tells the UI what it is drawn on:
```ts
{
  os: string;
  material: "liquid-glass" | "vibrancy" | "mica" | "none"; // behind the main window
  seeThrough: boolean; // false on Linux without a compositor, where see-through comes out black
  pill: {
    style: "notch" | "glass" | "taskbar" | "floating" | "mobile";
    notchWidth: number; notchHeight: number; // logical pixels, 0 without a notch
    dockHeight: number; // taskbar thickness in logical pixels, 0 off a taskbar
    anchor: "top" | "bottom"; side: "left" | "center" | "right"; // where it grows from
  };
}
```

On Windows the pill starts on the taskbar. Dragged off it, the pill stays where it was let go and becomes `floating`; dropped on the taskbar, it docks again. Both survive a restart. The shell takes a pill window at most 100 logical pixels thick one way or the other for a resting pill, so it may lie flat or stand upright.

On Android the app runs as a single full-screen `main` window with `pill.style = "mobile"`. There is no separate OS pill overlay window, system tray, or launch-at-login; the frontend renders an in-app mobile quick-action pill above the bottom navigation bar and runs the welcome tour in-page. Desktop-only pill window IPC commands are safe no-ops on Android, `notify` delivers native Android notifications directly from the single window, `save_received_file` writes to Downloads (falling back to app data `Downloads/` under Scoped Storage), and `check_for_update` selects `.apk` release assets while directing the user to the download URL for tap-install.

Events:
- `shell:changed` → `ShellInfo`, when the pill moves or the screens change.
- `main:shown` → sent to the main window just before it appears, so it can animate in.
- `welcome:closed` → when the first run's window goes, however it was closed.
- `courier:sync` → sent between the pill and main windows by `platform.ts` to share the session and theme.
- `update:progress` → `{ downloaded: number; total: number }`, emitted while `install_update` downloads a release asset.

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
- `PUT /device-keys` → `{ public_key }` → `200 { key_id }` *(this device's public key for offline delivery; see below)*
- `GET /users/:id/device-keys` → `200 { keys: [{ key_id, public_key }] }` *(connected, unblocked users only)*
- `POST /offline` → `{ transfer_id, to_user, file_name, file_size, mime_type?, sealed_size, sealed_keys: SealedKey[] }` → `201 { upload_url, expires_at_ms }` *(`413` over the size limit — default 1024 MiB / 1 GiB, configurable via `OFFLINE_MAX_FILE_MB` — `503` when no storage is set up)*
- `POST /offline/:id/complete` → `200 { expires_at_ms }` *(sender only, once the upload is done; the server checks the stored size and tells the recipient)*
- `GET /offline/:id` → `200 { download_url, file_size, sealed_size, sealed_keys }` *(recipient only; `410` once expired)*
- `GET /transfers` → `200 { transfers: TransferRecord[] }` *(authenticated user's sent/received transfers)*
- `GET /transfers/:id` → `200 { transfer: TransferRecord, events: TransferAuditEvent[] }` *(participant only)*

**Server-side enforcement:** every transfer path checks `ConnectionPolicy` against the `connections`/`blocks` tables — only **accepted, unblocked** pairs may exchange `transfer:request` / `rtc:signal`. Errors: `400` validation, `401` bad/absent credentials, `403` not-verified/wrong-party, `404` unknown or hidden, `409` conflict.

### WebSocket Events (`/ws`)
Authenticate with `Authorization: Bearer <jwt>` header (or `?token=<jwt>` query param for browser WebSocket APIs). All transfer messages enforce sender/recipient connection & block checks server-side.

- `presence:update` → `{ user_id, online: boolean }`. On connecting, one for each accepted connection, then only changes
- `transfer:request` → `{ transfer_id, from_user, to_user?, file_name, file_size, route, mime_type?, checksum_sha256? }`
- `transfer:response` → `{ transfer_id, accepted: boolean, reason?: "declined" | "busy" | "offline" }`
- `rtc:signal` → `{ transfer_id, from_user, to_user?, payload }` (SDP Offer/Answer or ICE candidate). `payload.attempt?` is absent on the first try and `2` on the relay retry
- `transfer:status` → `{ transfer_id, state, bytes_transferred, total_bytes?, error?, reason?, route? }` *(cancellation uses `state: "cancelled"`; `route` is `"direct"` or `"relay"`, sent by the sender with `state: "transferring"` once connected)*

*(Client-to-server `transfer:request` omits `from_user` or lets the server overwrite it from the authenticated session; server populates `from_user` on fan-out.)*

*(A `transfer:response` also goes to the recipient's own other windows and devices, so they stop offering a file that was answered elsewhere.)*

### Routes
Every transfer starts as `direct`. The route shown in the UI is the one the bytes really take.

1. **`direct`**: ICE is tried with every server, TURN included. If ICE itself picks a relayed candidate pair, the route becomes `relay`.
2. **`relay`**: when ICE fails, or has not connected after 12 s, and no byte has been sent, the sender starts over once with fresh TURN credentials, `iceTransportPolicy: "relay"` and `payload.attempt: 2`. The recipient answers that offer on a new peer connection and ignores signals from an older attempt. Without a TURN server there is nothing to fall back to, and the transfer fails.
3. **`offline`**: when the server answers `transfer:response { accepted: false, reason: "offline" }`, the sender delivers the same `transfer_id` through storage.

### Offline Delivery
Encryption happens on the devices. Storage and database only ever hold ciphertext and keys they cannot open. File name, size and type are visible to the server, as on the other routes.

- **Device keys**: each device makes a P-256 ECDH key pair per account and registers the raw 65-byte public key (base64). `key_id` is the hex SHA-256 of it. Revoking a device removes its key. The server hands out these keys, so it is trusted to hand out the right ones.
- **Sealed file**: a random AES-256-GCM key per transfer. The file is cut into 1 MiB pieces, each followed by its 16-byte tag. The nonce is 7 zero bytes, the piece number as uint32 BE, and `1` for the last piece or `0`. An empty file is one empty last piece. So `sealed_size = file_size + 16 * max(1, ceil(file_size / 1 MiB))`.
- **`SealedKey`** `{ key_id, ephemeral_key, wrapped_key }`, one per recipient device, all base64: the file key encrypted with AES-256-GCM (zero nonce) under HKDF-SHA256 of the ECDH secret between a fresh ephemeral key and the device key. HKDF salt is `ephemeral public key || device public key`, info is `courier-offline-v1`. The additional data is `JSON.stringify([transfer_id, sender_id, recipient_id, file_name, file_size])`.
- **Waiting**: the record stays `pending` for 7 days from `POST /offline`. Then it becomes `expired`, and both sides get `transfer:status`. The server deletes the stored file once the transfer has ended in any way. The bucket's own 7-day lifecycle rule is a second line of defence.
- **Taking it back**: the sender cancels with `transfer:status { state: "cancelled" }`, while uploading or while the file waits.
- **On reconnect**: the server sends `transfer:request { route: "offline" }` for every waiting file as soon as the recipient's socket opens. A download that broke off is offered again the same way, and may be accepted again.
- **Bucket CORS**: apps upload and download straight from storage with presigned URLs, so the bucket must allow `PUT` and `GET` from any origin. MinIO does by default. R2 and B2 need a rule.

### DataChannel Wire Framing (Direct P2P)
Ordered binary `RTCDataChannel` (`courier-transfer`, `binaryType = "arraybuffer"`), chunk size `16 KiB`–`64 KiB` (default `16 KiB`):
- JSON meta frame: `{ type: "meta", transferId, name, size, mimeType, totalChunks, chunkSize, checksumSha256?, resumeFromChunk?, swarmId? }`
- Binary chunk frame: `[4-byte uint32 BE chunkIndex][raw chunk bytes]`
- JSON EOF frame: `{ type: "eof", transferId, totalChunks, totalBytes, checksumSha256? }`
- JSON ack frame (receiver → sender): `{ type: "ack", transferId, ok: boolean, checksumSha256?, error? }`

Optional client-side transfer capabilities (zero breaking changes to wire compatibility):
- **Rename on send:** editable destination filename sanitized before transfer creation.
- **Batch & bulk send:** multi-file batches and multi-recipient sends sharing an optional `swarmId`.
- **Resumable checkpoints:** `courier.resume.v1` chunk checkpoints with `resumeFromChunk` continuation.
- **File Firewall & Pre-flight Inspector:** client-side extension, double-extension, RLO spoof, magic-byte, and ZIP central-directory inspection (`strict | balanced | off`, default `balanced`).
- **Folders & ZIPs:** pure-TS PKZIP archive creation (`STORE` + CRC-32) for folder/multi-file sends.
- **Peer-assisted chunk exchange:** rarest-first `SwarmCoordinator` distributing chunks across recipients to offload the sender.

---

## 3. Transfer State Machine (`transfer/` ↔ `src/`)

Valid states:
`pending | accepted | declined | transferring | completed | cancelled | failed | expired`

Valid transitions:
- `pending` → `accepted | declined | expired | cancelled | failed` *(`failed` when the server refuses it, or an offline upload breaks off)*
- `accepted` → `transferring | cancelled | failed`
- `transferring` → `completed | cancelled | failed`

Client-side sub-state during `accepted` (does not alter wire `TransferState`):
`ConnectionPhase = "idle" | "negotiating" | "connecting" | "open" | "closing" | "closed"`
