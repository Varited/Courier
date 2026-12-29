# Shared Contracts

All cross-module boundaries are locked in [`docs/contracts.md`](https://github.com/Varited/Courier/blob/main/docs/contracts.md). Update the contract before changing any interface across layers.

## 1. Tauri IPC Contract (`src-tauri/` ↔ `src/`)

Key commands exposed to `src/lib/platform.ts`:

| Command | Purpose |
|---|---|
| `get_app_info`, `get_platform`, `get_shell_info` | Returns app metadata, OS (`macos \| windows \| linux \| android`), and `ShellInfo` (window material & pill geometry). |
| `toggle_main_window`, `open_welcome`, `close_welcome` | Manages the `main` window and first-run `welcome` overlay. |
| `pill_spot`, `drag_pill`, `lift_pill`, `get_pill_position`, `set_pill_position`, `resize_pill`, `shape_pill_glass` | Positions, resizes, and morphs the floating pill (including macOS Liquid Glass). |
| `set_app_theme`, `notify`, `get_launch_at_login`, `set_launch_at_login` | Theme sync, native notifications, and startup behavior. |
| `save_received_file`, `open_file_location`, `get_file_meta`, `read_dropped_file` | Safe Downloads saving (never overwrites existing files) and chunked reading of dropped files. |
| `check_for_update`, `install_update` | Checks GitHub Releases for newer SemVer tags, verifies SHA-256, and updates in place. |

### Shell events
- `shell:changed` — Emitted when the pill moves or displays change (`ShellInfo`).
- `main:shown` — Sent to the main window right before it appears.
- `welcome:closed` — Emitted when the welcome tour closes.
- `courier:sync` — Syncs session and theme state between `pill` and `main` windows.
- `update:progress` — `{ downloaded, total }` while `install_update` downloads a release.

## 2. REST API (`/api/v1`)

| Area | Endpoints |
|---|---|
| **Health** | `GET /health` |
| **Auth & Devices** | `POST /auth/register`, `POST /auth/verify`, `POST /auth/login`, `POST /auth/logout`, `GET /devices`, `DELETE /devices/:id` |
| **Connections** | `GET /users/lookup?username=<exact>`, `GET /connections`, `POST /connections/request`, `POST /connections/:id/respond`, `POST /connections/:id/block`, `DELETE /connections/:id` |
| **WebRTC & Keys** | `GET /rtc/ice-servers`, `PUT /device-keys`, `GET /users/:id/device-keys` |
| **Offline Vault** | `POST /offline`, `POST /offline/:id/complete`, `GET /offline/:id` |
| **History** | `GET /transfers`, `GET /transfers/:id` |

## 3. WebSocket Events (`/ws`)

Authenticate with `Authorization: Bearer <jwt>` or `?token=<jwt>`:

- `presence:update` → `{ user_id, online }`
- `transfer:request` → `{ transfer_id, from_user, to_user?, file_name, file_size, route, mime_type?, checksum_sha256? }`
- `transfer:response` → `{ transfer_id, accepted, reason? }`
- `rtc:signal` → `{ transfer_id, from_user, to_user?, payload }` (`payload.attempt` is absent on try 1 and `2` on relay retry)
- `transfer:status` → `{ transfer_id, state, bytes_transferred, total_bytes?, error?, reason?, route? }`

## 4. Transfer State Machine

Every transfer moves through one of these canonical states:

```
pending ─▶ accepted ─▶ transferring ─▶ completed
   │          │              │
   ├─▶ declined              ├─▶ cancelled
   ├─▶ expired               └─▶ failed
```
