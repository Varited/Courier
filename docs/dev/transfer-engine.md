---
description: Chunking, encryption, relay fallback, and state transitions.
---

# Transfer engine

The transfer layer pairs a **Rust crate (`transfer/`)** with the **TypeScript client engine (`src/lib/transfer/`)** so state transitions, chunking, encryption, and route fallbacks behave predictably.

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
3. If ICE fails, or the DataChannel has not opened after 12 seconds (for example behind a symmetric NAT), and no bytes have been sent, the sender automatically initiates a second attempt with `payload.attempt = 2`, fresh TURN credentials, and relay candidates only.
4. The receiver answers on a new peer connection and ignores signals from the older attempt.

The relay attempt gets 20 seconds. Without a TURN server there is nothing to fall back to, and the transfer fails.

## Wire format

Files travel over an ordered `RTCDataChannel` named `courier-transfer`. Chunks are 16 KiB by default and at most 64 KiB.

| Frame | Contents |
|---|---|
| Meta | JSON: name, size, type, chunk count and size, optional SHA-256 |
| Chunk | 4-byte big-endian index, then the raw bytes |
| End | JSON: total chunks and bytes, optional SHA-256 |
| Ack | JSON from the receiver: `ok`, or an error |

## Sealing offline files

Each file gets a random AES-256-GCM key and is encrypted in 1 MiB pieces, each followed by a 16-byte tag. That key is then wrapped once per recipient device, using P-256 ECDH and HKDF-SHA256.

The wrap is bound to the transfer, sender, recipient, file name, and size. Change any of them and the key will not open. The exact layout is in [`docs/contracts.md`](https://github.com/Varited/Courier/blob/main/docs/contracts.md).

## Testing the transfer engine

```bash
# TypeScript transfer unit & mock tests
npm test

# Rust transfer crate tests
cargo test -p courier-transfer
```
