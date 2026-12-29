# Transfer Engine (`transfer/` & `src/lib/transfer/`)

Courier's transfer layer pairs a **Rust crate (`transfer/`)** with the **TypeScript client engine (`src/lib/transfer/`)** so state transitions, chunking, encryption, and route fallbacks behave predictably.

## Client modules (`src/lib/transfer/`)

| File | What it handles |
|---|---|
| `controller.ts` | Orchestrates transfer lifecycle, route selection, and automatic relay retry. |
| `signaling.ts` & `ice.ts` | WebSocket signaling glue and ICE/STUN/TURN configuration. |
| `live.ts` | WebRTC DataChannel transport for direct and relay routes. |
| `offline.ts` | Encrypted upload/download flow for 7-day S3 offline delivery. |
| `seal.ts` | Client-side encryption and per-device key sealing (`PUT /device-keys`, `GET /users/:id/device-keys`). |
| `chunking.ts` & `reassembly.ts` | Deterministic chunk slicing, ordering, and SHA-256 verification. |
| `progress.ts` & `resume.ts` | Byte counters, speed/ETA smoothing, and resume support. |
| `firewall.ts` & `inspect.ts` | Local file-safety checks (`strict`, `balanced`, `off`) before accepting incoming files. |
| `stateMachine.ts` | Enforces valid transitions across the 8 canonical transfer states. |

## How relay fallback works

1. On the first connection attempt, the sender emits `rtc:signal` without `payload.attempt`.
2. Both peers try direct P2P via STUN candidates.
3. If the DataChannel fails to open within the timeout (for example behind a symmetric NAT), the sender automatically initiates a second attempt with `payload.attempt = 2`, forcing TURN relay candidates.

## Testing the transfer engine

```bash
# TypeScript transfer unit & mock tests
npm test

# Rust transfer crate tests
cargo test -p courier-transfer
```
