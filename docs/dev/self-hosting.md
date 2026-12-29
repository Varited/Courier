# Self-Hosting & Code Signing

You can run Courier's entire backend locally with Docker Compose, or deploy it using free-tier cloud services.

## Local stack (`docker-compose.yml`)

Copy `.env.example` to `.env` and start PostgreSQL, Redis, and MinIO:

```bash
cp .env.example .env
docker compose up -d
```

Set `DEV_SKIP_EMAIL_VERIFY=true` during local development if you don't want to configure an email provider.

## Cloud free-tier stack

| Service | Provider | Key Environment Variables |
|---|---|---|
| **Backend** | Render (`server/Dockerfile`) | `PORT`, `JWT_SECRET` |
| **PostgreSQL** | Neon | `DATABASE_URL` |
| **Redis** | Upstash | `REDIS_URL` |
| **S3 Offline Vault** | Backblaze B2 or Cloudflare R2 | `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `OFFLINE_MAX_FILE_MB` |
| **STUN / TURN** | Google STUN + Metered.ca | `STUN_URL`, `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` |
| **Email** | Resend | `RESEND_API_KEY` |

::: warning S3 lifecycle rule
Configure a **7-day bucket lifecycle expiration rule** on your S3-compatible bucket so expired offline payloads are always cleaned up at the storage layer too.
:::

---

## Windows Code Signing (Free via SignPath Foundation)

Courier's Windows installers (`.exe` / `.msi`) trigger **Windows Defender SmartScreen** on a user's first browser download until they are Authenticode-signed. Subsequent in-app updates downloaded by Courier's updater do not receive the browser `Zone.Identifier` ("Mark of the Web") and generally avoid SmartScreen.

### Enable free open-source signing (one-time)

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
