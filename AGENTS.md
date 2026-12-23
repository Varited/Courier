# Courier — Team & AI Agent Guide

> **Project:** Courier (Cross-platform File Transfer Desktop App)
> **Product Spec:** [PROMPT.md](./PROMPT.md)
> **Logo:** `logo.png` in the repository root (placeholder — to be finalized)

---

## 1. Tech Stack Summary

- **Desktop & Native Shell:** Tauri 2 (Rust) — Windows, macOS, Linux
- **Frontend UI:** React, TypeScript, Tailwind CSS
- **Backend Server:** Rust (Axum), WebSockets
- **Data & Presence:** PostgreSQL (accounts, devices, connections, transfers), Redis (online presence, ephemeral state)
- **File Delivery:** WebRTC DataChannels (direct), STUN/TURN or WS relay (fallback), S3-compatible storage (7-day encrypted offline delivery)

---

## 2. Hackathon Work Distribution (4-Member Split)

To minimize merge conflicts and let everyone build in parallel, each team member owns a distinct layer and directory:

### Member 1: Desktop Shell & Floating Pill (`src-tauri/`)
- Tauri 2 app setup, multi-window config (frameless always-on-top **Floating Pill** + **Main Window**).
- OS-level file drag-and-drop onto the pill, system tray, autostart on login, native notifications, and "open file location".
- Persist pill screen position and OS theme detection.
- Expose clean Tauri IPC commands (`invoke`) for the React UI.

### Member 2: Frontend UI (`src/`)
- **Floating Pill** states: Idle, Expanded (quick connections/actions), File Dropped (file info + recipient picker), Transferring (progress/speed/ETA/cancel), Incoming File (alert + Accept/Decline).
- **Full App Screens:** Home, Connections, Inbox, Transfers, Settings.
- Integrate `logo.png` in the pill, tray/app icon, and main window header.
- Keep UI modern, minimal, and OS-theme aware (light/dark).

### Member 3: Backend API, Auth & Realtime Signaling (`server/`)
- Axum REST API: account registration, email verification, login, device registration/revocation, exact-username lookup, connection requests, remove/block enforcement.
- **Security rule:** Always enforce connection/block permissions server-side.
- PostgreSQL schema & migrations; Redis online-presence tracking.
- WebSocket server for live events (online status, incoming file requests, accept/decline, WebRTC SDP/ICE signaling).

### Member 4: Hybrid Transfer Engine & Offline Delivery (`transfer/` + infra)
- Client-side file encryption/decryption (before sending and before offline S3 upload).
- **Route 1 (Direct):** WebRTC DataChannel chunked file transfer with progress, speed, ETA, and cancel.
- **Route 2 (Relay):** STUN/TURN (or server relay) fallback when direct P2P fails.
- **Route 3 (Offline):** Upload encrypted payload to S3-compatible storage (e.g., MinIO locally) with 7-day TTL/expiry cleanup and notification on recipient reconnect.

---

## 3. Shared Contracts (Locked in `docs/contracts.md`)

All 3 cross-module interfaces live in [docs/contracts.md](./docs/contracts.md). Update it before changing any boundary:
1. **Tauri IPC Contract** (Member 1 ↔ Member 2): Commands for window toggle, drag-drop payload, save path, notifications.
2. **REST & WebSocket Schema** (Member 3 ↔ Member 2 & 4): Auth headers, connection endpoints, WS event types (`presence:update`, `transfer:request`, `transfer:response`, `rtc:signal`, `transfer:status`).
3. **Transfer State Machine** (Member 2 ↔ Member 4): `pending | accepted | declined | transferring | completed | cancelled | failed | expired`.

---

## 4. Hackathon Build Order (MVP First)

1. **Scaffold (Done):** Tauri 2 + React + Axum + `transfer/` + `docs/contracts.md` + `server/Dockerfile` + `.env.example` (plus `docker-compose.yml` for local Postgres, Redis, MinIO).
2. **Core Loop:** Floating pill UI + Auth + Exact-username connections + WS online status.
3. **First Transfer:** Direct WebRTC DataChannel transfer with Accept / Decline / Progress / Cancel.
4. **Resilience:** Relay fallback for restricted networks + 7-day encrypted S3 offline delivery.
5. **Polish:** Autostart, pill position memory, OS notifications, cross-platform smoke tests.

---

## 5. Rules for AI Agents & Credit Optimization

To save AI credits and avoid context bloat:
1. **Read selectively:** Reference `AGENTS.md` and `PROMPT.md` once; use targeted searches (`rg`) and line-range reads instead of reading entire files.
2. **Stay in your lane:** Only modify files in your assigned directory unless updating a shared contract agreed upon by the team.
3. **Mock boundaries:**
   - Frontend (Member 2) should be testable in a browser with mocked Tauri IPC / WS responses.
   - Backend (Member 3) should be testable via `curl`/integration tests without needing the Tauri UI.
4. **Batch operations:** Group related edits, searches, and test runs together rather than making single-step round trips.
5. **No unnecessary changes:** Do not refactor unrelated code, add unrequested features, or change project structure without team agreement.

---

## 6. Git & Local Dev Conventions

- **Branches:** Keep `main` always runnable. Use feature branches per owner:
  - `feat/tauri-shell` (Member 1)
  - `feat/ui` (Member 2)
  - `feat/backend-api` (Member 3)
  - `feat/transfer-engine` (Member 4)
- **Root Assets:** Place the finalized app logo at `logo.png` in the project root.
- avoid calling `@tauri-apps/api` directly inside components—wrap those calls in a single `src/lib/platform.ts` helper with a browser fallback. That way, you don't have to build a separate "demo site" later; your app is the live link.

---

## 7. Cloud Free Tier & Verification Commands

- **Cloud Free Tier Stack** (configured via [.env.example](./.env.example); never commit `.env` or secrets):
  - **Backend:** Render / Koyeb via [server/Dockerfile](./server/Dockerfile)
  - **PostgreSQL:** Neon (`DATABASE_URL`)
  - **Redis:** Upstash (`REDIS_URL`)
  - **S3 Offline Storage:** Backblaze B2 or Cloudflare R2 (`S3_*`, 7-day bucket lifecycle rule)
  - **STUN / TURN:** Google STUN + Metered.ca free TURN (`STUN_URL`, `TURN_*`)
  - **Email Verification:** Resend (`RESEND_API_KEY`, or `DEV_SKIP_EMAIL_VERIFY=true` during hackathon)
- **Tests-First & Lane Commands:** Write/update tests before feature code and verify your lane before pushing:
  - **Frontend (`src/`):** `npm test` and `npm run build`
  - **Backend (`server/`):** `cargo test -p courier-server`
  - **Transfer (`transfer/`):** `cargo test -p courier-transfer`
  - **Tauri Shell (`src-tauri/`):** `cargo test -p courier` *(Note: on Windows, Rust/Tauri builds require MSVC `link.exe` from Visual Studio C++ Build Tools.)*