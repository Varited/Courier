# Privacy & Security

## Contact privacy
- Email addresses are used only for authentication and never exposed to other users.
- Users are found by exact username only.
- Connection and block rules are enforced on the server for every REST call and WebSocket message. Blocked users get `404` on username lookup.

## Encryption
- **Direct and Relay:** Encrypted end-to-end over WebRTC DTLS with SHA-256 verification.
- **Offline vault:** Encrypted on the sender's device before upload, with the file key sealed for each of the recipient's registered device public keys (`PUT /device-keys`).
- **7-day expiry:** Uncollected offline files are deleted automatically after 7 days.

## Sessions and device revocation
- Passwords are stored as salted hashes, never plaintext.
- Login issues a 7-day JWT tied to a server-side session.
- Revoking a device in **Settings → Signed-in devices** invalidates its sessions immediately.
