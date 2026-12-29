# Architecture Overview

Courier is organized into four cleanly separated layers so desktop, UI, backend, and transfer logic can be developed and tested independently.

## Repository layout

| Directory | Language / Stack | Responsibility |
|---|---|---|
| `src-tauri/` | Rust · Tauri 2 | Native windows (`main`, `pill`, `welcome`), OS drag-drop, system tray, autostart, notifications, auto-updater, and file I/O. |
| `src/` | React 19 · TypeScript · Tailwind v4 · Motion | Floating pill UI, full app screens, transfer client, local AI/safety helpers, and `platform.ts` browser fallback. |
| `server/` | Rust · Axum · PostgreSQL · Redis · S3 | Auth, device sessions, exact-username lookup, connection/block enforcement, WebSocket presence & signaling, and offline presigned URLs. |
| `transfer/` | Rust | Shared transfer protocol, chunking, progress tracking, and state machine logic. |

## How the pieces talk

1. **Desktop Shell ↔ Frontend (`src-tauri/` ↔ `src/`):**
   Components never call `@tauri-apps/api` directly. Everything goes through `src/lib/platform.ts`, which delegates to Tauri IPC in desktop builds and provides a clean browser fallback so you can run and test the entire UI in a normal browser tab (`npm run dev`).
2. **Frontend ↔ Backend (`src/` ↔ `server/`):**
   REST calls under `/api/v1` handle accounts, devices, connections, ICE server credentials, and offline upload/download coordination. A persistent WebSocket at `/ws` carries `presence:update`, `transfer:request`, `transfer:response`, `rtc:signal`, and `transfer:status`.
3. **Device ↔ Device:**
   Once WebSocket signaling exchanges SDP offers/answers and ICE candidates, file chunks flow directly over a WebRTC DataChannel (or TURN relay if NAT traversal requires it).

## Running & testing locally

### Frontend (`src/`)
```bash
npm install
npm run dev      # Run UI in browser with platform fallbacks
npm test         # Run Vitest unit & UI tests
npm run build    # Type-check and build production bundle
```

### Tauri Desktop (`src-tauri/`)
```bash
npm run tauri:dev
```
*(On Windows, Rust/Tauri builds require MSVC `link.exe` from Visual Studio C++ Build Tools.)*

### Backend (`server/`) & Transfer crate (`transfer/`)
```bash
# Start local Postgres, Redis, and MinIO
docker compose up -d

# Run Rust tests
cargo test -p courier-server
cargo test -p courier-transfer
```
