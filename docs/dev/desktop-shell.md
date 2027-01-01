---
description: Windows, native materials, file drops, and saving in the Tauri 2 shell.
---

# Desktop shell

The Tauri 2 code in `src-tauri/` gives Courier its multi-window desktop presence, native materials, and safe file-system access.

## Windows

Courier runs up to three windows on desktop:
1. **`pill`**: Frameless, always-on-top floating pill window. At most 100 logical pixels thick in its resting state so it can lie flat on a taskbar/notch or stand upright.
2. **`main`**: The full app window (Home, Connections, Files, Settings).
3. **`welcome`**: A see-through first-run overlay positioned over the pill's screen, using `pill_spot` to point directly at the resting pill.

On **Android**, Courier runs as a single full-screen `main` window with `pill.style = "mobile"`, rendering an in-app quick-action pill above the bottom navigation bar. Desktop-only pill IPC commands become safe no-ops.

## Native materials and pill styles

`get_shell_info` returns a `ShellInfo` object describing what the UI is drawn on:

- **`material`:** `"liquid-glass"` (macOS), `"vibrancy"`, `"mica"` (Windows 11), or `"none"` (Linux without compositor / fallback).
- **`pill.style`:** `"notch"` | `"glass"` | `"taskbar"` | `"floating"` | `"mobile"`.
- **Windows taskbar docking:** The pill starts docked on the Windows taskbar. Dragging it off switches it to `"floating"`; dropping it back on the taskbar re-docks it. Both state and coordinates persist across restarts.

## File drops across platforms

- **macOS & Windows:** `dragDropEnabled: false` on the webview lets DOM `drop` events fire directly in React.
- **Linux (WebKitGTK):** WebKitGTK withholds native file drop payloads from DOM events, so the shell captures the drop (`dragDropEnabled: true`) and `bridgeNativeDrops()` in `src/lib/platform.ts` replays it as standard DOM events.

## Saving files and updating

- `save_received_file` writes incoming bytes to the user's **Downloads** folder (with Scoped Storage fallback on Android) using the percent-encoded `x-file-name` header, and never overwrites an existing file.
- `check_for_update` and `install_update` check GitHub Releases for newer SemVer tags, verify SHA-256 checksums, emit `update:progress` events, and replace the binary in place.
