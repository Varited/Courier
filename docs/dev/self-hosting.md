---
description: Run the Courier server on your computer or in the cloud, and point the app at it.
---

# Self-hosting

Run your own Courier server. It starts with one setting, and you add services as you need them.

## Start small

The server only requires `JWT_SECRET`. Everything else is optional while you try it out.

::: code-group

```bash [macOS and Linux]
export JWT_SECRET=$(openssl rand -hex 32)
export DEV_SKIP_EMAIL_VERIFY=true
cargo run -p courier-server
```

```powershell [Windows]
$env:JWT_SECRET = "a-long-random-secret"
$env:DEV_SKIP_EMAIL_VERIFY = "true"
cargo run -p courier-server
```

:::

Check that it is up:

```bash
curl http://localhost:8080/health
# {"status":"ok","service":"courier-server"}
```

::: warning Nothing is saved yet
Without `DATABASE_URL`, accounts and history live in memory and disappear when the server stops.
:::

## Add the full local stack

Docker Compose starts PostgreSQL, Redis, and MinIO for offline files. It also creates the bucket with its 7-day rule.

```bash
docker compose up -d
```

Then set these before starting the server. The server reads its environment and does not load `.env` by itself.

```bash
export DATABASE_URL=postgres://courier:courier_dev_password@localhost:5432/courier
export REDIS_URL=redis://localhost:6379
export S3_ENDPOINT=http://localhost:9000
export S3_REGION=us-east-1
export S3_BUCKET=courier-offline
export S3_ACCESS_KEY=courier_minio
export S3_SECRET_KEY=courier_minio_password
export STUN_URL=stun:stun.l.google.com:19302
```

Migrations run on their own at startup.

## Point the app at your server

The server address is built into the app. Set `VITE_SERVER_URL` when you build it. Without it, a development build uses `http://localhost:8080`.

```bash
VITE_SERVER_URL=https://courier.example.com npm run tauri:build
```

## Deploy it

The repository includes a `render.yaml` blueprint and a Dockerfile at `server/Dockerfile`. The project itself runs on these free plans, and any equivalent works.

| Service | Provider | Variables |
|---|---|---|
| Server | Render | `JWT_SECRET` |
| PostgreSQL | Neon | `DATABASE_URL` |
| Redis | Upstash | `REDIS_URL` |
| Offline storage | Backblaze B2 or Cloudflare R2 | `S3_*` (all five) |
| STUN and TURN | Google and Metered | `STUN_URL`, `TURN_*` |
| Email | Resend | `RESEND_API_KEY` |

What each one does, and what happens without it, is in [configuration](/dev/configuration).

### Set up the bucket

Offline delivery needs two rules on the bucket:

- **Lifecycle:** delete objects after 7 days. The server cleans up too, and this is the safety net.
- **CORS:** allow `PUT` and `GET` from any origin. The apps upload and download straight from storage. MinIO allows this by default. B2 and R2 do not.

## Sign the Windows installers

Courier's Windows installers (`.exe` / `.msi`) trigger **Windows Defender SmartScreen** on a user's first browser download until they are Authenticode-signed. Subsequent in-app updates downloaded by Courier's updater do not receive the browser `Zone.Identifier` ("Mark of the Web") and generally avoid SmartScreen.

### Set up SignPath once

1. Go to [SignPath Foundation](https://signpath.org) and click **Apply** in the top-right corner (requires the repository owner's GitHub/email identity).
2. Create a SignPath project linked to `Varited/Courier` with:
   - **Repository URL:** `https://github.com/Varited/Courier`
   - **Artifact configuration:** `release-signing` (signs `*.exe` and `*.msi` produced by GitHub Actions)
   - **Signing policy:** `release-signing`
3. Add these **GitHub repository settings** (`Settings → Secrets and variables → Actions`):
   - **Variable** `SIGNPATH_ENABLED` = `true`
   - **Variable** `SIGNPATH_ORGANIZATION_ID` = `<your SignPath org ID>`
   - **Secret** `SIGNPATH_API_TOKEN` = `<your SignPath CI API token>`

Once set, `.github/workflows/release.yml` automatically submits the Windows installers for free Authenticode signing before publishing the GitHub Release.
