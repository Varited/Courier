# Accounts & Connections

## Accounts and devices

Your connections belong to your account, so they appear on every device you sign in to.

- **Email is private:** Used only for sign-in and verification, never shown to other users.
- **Device list:** Each sign-in registers a device name (e.g. `MacBook Pro`, `Windows Desktop`).
- **Revoking a device:** Open **Settings → Signed-in devices** and click **Sign out device** to invalidate its session and key access immediately.

## Exact-username lookup

Courier has no public user directory. To add someone, you need their exact username.

- **Incoming requests:** Appear at the top of **Connections** with **Accept** and **Decline** actions.
- **Online status:** A green dot shows when a connection has Courier open on at least one device.

## Removing and blocking

- **Remove:** Removes the connection for both people. You can re-add each other later.
- **Block:** Dissolves the connection and prevents that account from looking up your username, sending requests, or sending files.

::: info Server-side enforcement
Blocks and connection checks are enforced on the server before any transfer request or WebRTC signal is forwarded.
:::
