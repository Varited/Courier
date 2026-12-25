# Windows Code Signing (Free via SignPath Foundation)

Courier's Windows installers (`.exe` / `.msi`) trigger **Windows Defender SmartScreen** on a user's first browser download until they are Authenticode-signed. Subsequent in-app updates downloaded by Courier's updater do not receive the browser `Zone.Identifier` ("Mark of the Web") and generally avoid SmartScreen.

## Enable free open-source signing (one-time)

1. Go to **SignPath Foundation**: https://signpath.org and click **Apply** in the top-right corner (requires the repository owner's GitHub/email identity).
2. Create a SignPath project linked to `Varited/Courier` with:
   - **Repository URL:** `https://github.com/Varited/Courier`
   - **Artifact configuration:** `release-signing` (signs `*.exe` and `*.msi` produced by GitHub Actions)
   - **Signing policy:** `release-signing`
3. Add these **GitHub repository settings** (`Settings → Secrets and variables → Actions`):
   - **Variable** `SIGNPATH_ENABLED` = `true`
   - **Variable** `SIGNPATH_ORGANIZATION_ID` = `<your SignPath org ID>`
   - **Secret** `SIGNPATH_API_TOKEN` = `<your SignPath CI API token>`

Once set, `.github/workflows/release.yml` automatically submits the Windows installers for free Authenticode signing before publishing the GitHub Release.
