# File Transfer Desktop App
## Product Specification

A simple explanation of what we're building, how people will use it, what the interface should look like, and what technology will power it.

---

## 1. What is the app?

A desktop app for quickly sending files to people you know.

The main feature is a small **floating pill** that stays on your screen. Drag a file onto it, choose a person, and send. The other person gets a request and can accept or decline.

The app is planned for **Windows, macOS, and Linux**.

## 2. How people use it

### Set up an account
1. Install the app.
2. Create an account using an email, username, and password.
3. Verify the email.
4. Sign in. The app registers the device.

One account can be used on multiple devices.

### Connect with someone
1. Enter their exact username.
2. Send a connection request.
3. They accept the request.
4. You can now send files to each other.

Only accepted connections can send files. Users can remove or block connections at any time.

### Send a file
1. Drag a file onto the floating pill.
2. The pill opens and shows the file name and size.
3. Choose a connected person.
4. The receiver gets a notification and a file request.
5. They accept or decline.
6. If accepted, the transfer starts and both people can see its progress.
7. When it finishes, the app shows that the file was delivered.

Closing the pill must not stop a transfer. The user can cancel a transfer explicitly.

### Receive a file
The incoming request shows who sent the file, its name, and its size. The receiver chooses **Accept** or **Decline**. After a successful transfer, they can open the file's location.

## 3. How the floating pill should look and work

The pill is the app's quick-access control. It should be small, clean, and unobtrusive.

- **Idle:** A compact pill with the app identity and a simple status indicator.
- **Expanded:** Clicking it opens a small panel with connections, online status, incoming files, recent transfers, and quick actions.
- **File dropped:** It expands into a drop area, then shows the selected file and recipient picker.
- **Transferring:** Shows progress, and where available, speed and estimated time. Includes a cancel action.
- **Incoming file:** Shows an alert or badge. Opening it reveals the sender and Accept or Decline actions.

The pill should use the same custom design on all desktop platforms. It remembers its last position, launches when the computer starts, and follows the operating system's theme.

## 4. The full app

The full window is for managing things that need more space.

| Screen | What it does |
|---|---|
| **Home** | Shows online connections, incoming files, active transfers, and recent activity. |
| **Connections** | Find people by exact username, manage requests, and remove or block connections. |
| **Inbox** | Shows incoming file requests and files waiting for delivery. |
| **Transfers** | Shows active, completed, cancelled, and failed transfers. |
| **Settings** | Account, devices, notifications, startup, pill position, theme, and other preferences. |

### Visual direction

Keep the interface modern and minimal. Use clear text, comfortable spacing, simple icons, and obvious actions. Avoid clutter. Sending or accepting a file should be easy to understand without instructions.

## 5. How file delivery works

The app uses a **hybrid transfer system**, which means it has more than one way to deliver a file.

1. **Direct transfer:** When possible, the sender's device sends the file straight to the receiver's device. This is the preferred route.
2. **Relay transfer:** If the devices cannot connect directly because of network restrictions, a relay server passes the encrypted file data between them.
3. **Offline delivery:** If the receiver is offline, the app stores an encrypted temporary copy so they can collect it later.

The server helps devices find each other and coordinate transfers. It should not carry file data when a direct connection is working.

## 6. Offline files

If the receiver is offline, the sender can leave a file for them.

- The file is encrypted before being stored.
- The receiver is notified when they come online.
- The receiver still chooses whether to accept or decline.
- The file is kept for **up to seven days**.
- If it is not collected before expiry, it is automatically deleted.

This is temporary delivery, not permanent cloud storage.

## 7. Accounts, devices, and privacy

- Email is used for account sign-in and verification. It is not shown as the user's public identity.
- People are found through exact username lookup, not a public searchable directory.
- Connections belong to the account, so they are available across that user's devices.
- Users can view and revoke signed-in devices.
- Blocking someone prevents them from sending connection requests or files.
- The server must check connection permissions. Hiding a button in the app is not enough.

## 8. Security

Files should be encrypted while being transferred and while waiting in temporary storage. Passwords must be stored securely, never as readable text.

The system should use protected login sessions, verify email addresses, and allow users to sign out or revoke devices. The server should coordinate delivery without needing to read the contents of users' files.

## 9. Technology we plan to use

| Technology | What it is for |
|---|---|
| **Tauri 2** | Packages the app for Windows, macOS, and Linux, with access to desktop features. |
| **React** | Builds the pill and the app screens. |
| **TypeScript** | The main language for the interface, helping keep the code organised and catch mistakes. |
| **Tailwind CSS** | Styles the interface consistently. |
| **Rust** | Handles native desktop features and backend networking components. |
| **Axum** | Builds the backend APIs and server. |
| **PostgreSQL** | Stores accounts, connections, devices, and transfer information. |
| **Redis** | Tracks temporary information such as who is currently online. |
| **WebSockets** | Sends live updates, such as incoming requests and transfer status. |
| **WebRTC DataChannels** | Enables direct file transfer between devices. |
| **STUN and TURN** | Help devices connect across different networks, including through a relay when needed. |
| **S3-compatible storage** | Temporarily stores encrypted files for offline delivery. |

In simple terms, **React and TypeScript build what users see**, Tauri and Rust connect the app to the desktop, and the backend manages accounts, connections, and transfers.

## 10. Cross-platform behaviour and preferences

The app should feel consistent on Windows, macOS, and Linux.

- The pill uses the same visual design on each platform.
- It remembers its last position.
- It starts automatically with the computer.
- It supports dragging files from the operating system's file manager.
- It uses both desktop notifications and alerts inside the pill.
- Its theme follows the operating system.

Some desktop features, such as startup and notifications, need platform-specific integration.

A browser version could be considered later, but browsers cannot provide the same reliable always-visible floating pill and desktop integration. The desktop app is the main focus.

## 11. What we should build first

Build and test the core experience before adding every advanced feature:

1. Desktop app and floating pill.
2. Account creation, sign-in, and connections.
3. Online status and live notifications.
4. A working file transfer with accept, decline, progress, and cancel.
5. Relay support for networks where direct transfer fails.
6. Offline delivery with seven-day expiry.
7. Reliability, platform testing, and UI polish.

The biggest technical challenge is making file transfers work reliably across different networks. Test direct transfer and relay behaviour early.

---

## The intended final experience

The app should feel like a small desktop utility that is always ready when needed.

A user installs it, connects with someone by username, drags a file onto the pill, chooses that person, and sends. The receiver stays in control and accepts or declines. The app chooses the best available delivery route and handles offline recipients with temporary encrypted storage.

**Simple on the outside, reliable and secure underneath.**
