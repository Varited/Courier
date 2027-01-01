---
description: The four layers of Courier, how they talk, and how to run each one.
---

# Architecture

Four layers with fixed boundaries, so each one can be built and tested without the others.

## Repository layout

| Directory | Language / Stack | Responsibility |
|---|---|---|
| `src-tauri/` | Rust · Tauri 2 | Native windows (`main`, `pill`, `welcome`), OS drag-drop, system tray, autostart, notifications, auto-updater, and file I/O. |
| `src/` | React 19 · TypeScript · Tailwind v4 · Motion | Floating pill UI, full app screens, transfer client, local AI/safety helpers, and `platform.ts` browser fallback. |
| `server/` | Rust · Axum · PostgreSQL · Redis · S3 | Auth, device sessions, exact-username lookup, connection/block enforcement, WebSocket presence & signaling, and offline presigned URLs. |
| `transfer/` | Rust | Shared transfer protocol, chunking, progress tracking, and state machine logic. |

## How the pieces talk

### Shell and frontend

Components never call `@tauri-apps/api` directly. Everything goes through `src/lib/platform.ts`, which delegates to Tauri IPC in desktop builds and falls back to browser behavior everywhere else. That is why the whole UI runs in a normal tab with `npm run dev`.

### Frontend and server

REST calls under `/api/v1` handle accounts, devices, connections, ICE server credentials, and offline upload/download coordination. A persistent WebSocket at `/ws` carries `presence:update`, `presence:location`, `transfer:request`, `transfer:response`, `rtc:signal`, and `transfer:status`.

### Device and device

Once WebSocket signaling exchanges SDP offers/answers and ICE candidates, file chunks flow directly over a WebRTC DataChannel (or TURN relay if NAT traversal requires it).

## Run and test it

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
::: info On Windows
Rust and Tauri builds need MSVC `link.exe`, from the Visual Studio C++ Build Tools.
:::

### Server (`server/`) and transfer crate (`transfer/`)
```bash
# Start local Postgres, Redis, and MinIO
docker compose up -d

# Run Rust tests
cargo test -p courier-server
cargo test -p courier-transfer
```

To run the server itself, see [self-hosting](/dev/self-hosting).
