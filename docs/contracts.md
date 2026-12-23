# Courier — Shared Contracts

Agreed interfaces across all 4 team members. Update this file before changing any cross-module boundary.

---

## 1. Tauri IPC Contract (`src-tauri/` ↔ `src/` via `src/lib/platform.ts`)

| Command | Args | Returns | Owner |
|---|---|---|---|
| `get_app_info` | — | `{ name: string; version: string }` | Member 1 |
| `toggle_main_window` | — | `void` | Member 1 |
| `get_pill_position` | — | `{ x: number; y: number } \| null` | Member 1 |
| `set_pill_position` | `{ x: number; y: number }` | `void` | Member 1 |
| `open_file_location` | `{ path: string }` | `void` | Member 1 |

Events emitted to frontend:
- `pill:file-dropped` → `{ paths: string[] }`

---

## 2. REST & WebSocket Schema (`server/` ↔ `src/` & `transfer/`)

### REST Endpoints (Base: `/api/v1`)
- `GET /health` → `200 { status: "ok", service: "courier-server" }`
- `POST /auth/register` → `{ email, username, password }`
- `POST /auth/login` → `{ email, password, device_name }`
- `GET /users/lookup?username=<exact>` → exact username match only
- `POST /connections/request` → `{ username }`
- `POST /connections/:id/respond` → `{ accept: boolean }`
- `POST /connections/:id/block` → blocks user server-side

### WebSocket Events (`/ws`)
- `presence:update` → `{ user_id, online: boolean }`
- `transfer:request` → `{ transfer_id, from_user, file_name, file_size, route }`
- `transfer:response` → `{ transfer_id, accepted: boolean }`
- `rtc:signal` → `{ transfer_id, from_user, payload }` (SDP / ICE)
- `transfer:status` → `{ transfer_id, state, bytes_transferred }`

---

## 3. Transfer State Machine (`transfer/` ↔ `src/`)

Valid states:
`pending | accepted | declined | transferring | completed | cancelled | failed | expired`

Valid transitions:
- `pending` → `accepted | declined | expired | cancelled`
- `accepted` → `transferring | cancelled | failed`
- `transferring` → `completed | cancelled | failed`
