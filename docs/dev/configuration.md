---
description: Every environment variable the Courier server reads, with defaults.
---

# Configuration

The server is set up entirely through environment variables. Only `JWT_SECRET` is required.

## Core

| Variable | What it does | If unset |
|---|---|---|
| `JWT_SECRET` | Signs session tokens. Use a long random value. | The server will not start |
| `SERVER_PORT` | Port to listen on. | Uses `PORT`, then `8080` |
| `DATABASE_URL` | PostgreSQL for accounts, connections, and history. | Kept in memory, lost on restart |
| `REDIS_URL` | Redis for signaling. | Kept in memory |

## Offline delivery

Set all five `S3_*` variables. If any is missing, offline delivery is off and `POST /offline` returns `503`.

| Variable | What it does |
|---|---|
| `S3_ENDPOINT` | Address of the storage service |
| `S3_REGION` | Region, such as `us-east-1` |
| `S3_BUCKET` | Bucket name |
| `S3_ACCESS_KEY` | Access key |
| `S3_SECRET_KEY` | Secret key |
| `OFFLINE_MAX_FILE_MB` | Largest file that may wait, in MB. Defaults to `1024` |

## Connections between devices

| Variable | What it does |
|---|---|
| `STUN_URL` | Helps devices find a direct path |
| `TURN_URL` | Relay for strict networks. Separate several with commas |
| `TURN_USERNAME` | Relay username |
| `TURN_PASSWORD` | Relay password |

Without a TURN server, transfers that cannot connect directly will fail.

## Email

| Variable | What it does |
|---|---|
| `RESEND_API_KEY` | Sends verification emails through Resend |
| `DEV_SKIP_EMAIL_VERIFY` | Set to `true` to skip verification. For development only |

## AI assistant

| Variable | What it does | If unset |
|---|---|---|
| `AI_API_KEY` | Key for any OpenAI-compatible provider. | The apps use on-device rules |
| `AI_BASE_URL` | Provider address. | `https://ai.hackclub.com/proxy/v1` |
| `AI_MODEL` | Model name. | `openai/gpt-4o-mini` |

## App build

| Variable | What it does | If unset |
|---|---|---|
| `VITE_SERVER_URL` | Server the app connects to. Read when the app is built. | `http://localhost:8080` in development |
