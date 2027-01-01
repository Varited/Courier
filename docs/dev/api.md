---
description: Courier REST endpoints, WebSocket events, and error codes.
---

# API reference

REST for accounts and setup, one WebSocket for everything live.

REST paths start with `/api/v1`. Send the token from login with each request, except where noted:

```http
Authorization: Bearer <token>
```

## Try it

```bash
API=http://localhost:8080/api/v1

curl -X POST $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"maya@example.com","username":"maya","password":"correct-horse"}'

curl -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"maya@example.com","password":"correct-horse","device_name":"Laptop"}'
# { "token": "...", "user": {...}, "device": {...}, "expires_at_ms": ... }
```

## Accounts and devices

| Endpoint | Body | Notes |
|---|---|---|
| `POST /auth/register` | `email, username, password` | No token needed |
| `POST /auth/verify` | `email, token` | No token needed |
| `POST /auth/login` | `email, password, device_name?` | No token needed. The session lasts 7 days |
| `POST /auth/logout` | | Ends this session |
| `GET /devices` | | Lists your devices |
| `DELETE /devices/:id` | | Signs a device out and removes its key |

## People

| Endpoint | Body | Notes |
|---|---|---|
| `GET /users/lookup?username=` | | Exact match only. `404` if either side blocked the other |
| `GET /connections` | | Returns `connections`, `incoming`, and `outgoing` |
| `POST /connections/request` | `username` | |
| `POST /connections/:id/respond` | `accept` | Recipient only |
| `POST /connections/:id/block` | | Also ends the connection |
| `DELETE /connections/:id` | | Either person |
| `PUT /location` | `lat, lon, label` | Approximate position for the map |

## Transfers

| Endpoint | Body | Notes |
|---|---|---|
| `GET /transfers` | | Everything you sent or received |
| `GET /transfers/:id` | | The transfer and its events. Participants only |
| `GET /rtc/ice-servers` | | STUN and TURN servers |

## Offline delivery

| Endpoint | Body | Notes |
|---|---|---|
| `PUT /device-keys` | `public_key` | Registers this device's key |
| `GET /users/:id/device-keys` | | Connected people only |
| `POST /offline` | `transfer_id, to_user, file_name, file_size, mime_type?, sealed_size, sealed_keys` | Returns an upload URL |
| `POST /offline/:id/complete` | | Sender only, after the upload |
| `GET /offline/:id` | | Recipient only. Returns a download URL and keys |

## Status and AI

| Endpoint | Body | Notes |
|---|---|---|
| `GET /health` | | No token needed. Also at the root |
| `GET /ai/status` | | No token needed. Returns `enabled` and `model` |
| `POST /ai/analyze` | `task`, plus file details | `task` is `summarize`, `rename`, `firewall`, or `troubleshoot` |

## Errors

Errors return JSON with an `error` message.

| Status | Meaning |
|---|---|
| `400` | Something in the request is not valid |
| `401` | The token is missing or expired |
| `403` | Email not verified, or this is not yours to change |
| `404` | It does not exist, or you may not know that it does |
| `409` | It conflicts with the current state, such as a taken username |
| `410` | The offline file has expired |
| `413` | Too large for offline delivery |
| `502` | A service the server relies on did not respond properly |
| `503` | That feature is not set up on this server |

## WebSocket

Connect to `/ws` at the root, not under `/api/v1`. Use the same header, or `?token=<token>` in a browser. Messages look like `{ "event": "...", "data": { ... } }`.

| Event | Data |
|---|---|
| `presence:update` | `user_id, online` |
| `presence:location` | `user_id, location` |
| `transfer:request` | `transfer_id, from_user, to_user?, file_name, file_size, route, mime_type?, checksum_sha256?` |
| `transfer:response` | `transfer_id, accepted, reason?` |
| `rtc:signal` | `transfer_id, from_user, to_user?, payload` |
| `transfer:status` | `transfer_id, state, bytes_transferred, total_bytes?, error?, reason?, route?` |

`reason` is `declined`, `busy`, or `offline`. When it is `offline`, send the same `transfer_id` through offline delivery.

The server fills in `from_user` from the session, and only passes messages between people who are connected and have not blocked each other.
