---
description: Tauri commands, shell events, and the transfer state machine.
---

# Contracts

The commands, events, and states every layer agrees on. The locked version is [`docs/contracts.md`](https://github.com/Varited/Courier/blob/main/docs/contracts.md). Update it before you change an interface.

## Tauri commands

The main commands available to `src/lib/platform.ts`:

| Command | Purpose |
|---|---|
| `get_app_info`, `get_platform`, `get_shell_info` | Returns app metadata, OS (`macos \| windows \| linux \| android`), and `ShellInfo` (window material & pill geometry). |
| `toggle_main_window`, `open_welcome`, `close_welcome` | Manages the `main` window and first-run `welcome` overlay. |
| `pill_spot`, `drag_pill`, `lift_pill`, `get_pill_position`, `set_pill_position`, `resize_pill`, `shape_pill_glass` | Positions, resizes, and morphs the floating pill (including macOS Liquid Glass). |
| `set_app_theme`, `notify`, `get_launch_at_login`, `set_launch_at_login` | Theme sync, native notifications, and startup behavior. |
| `save_received_file`, `open_file_location`, `get_file_meta`, `read_dropped_file` | Safe Downloads saving (never overwrites existing files) and chunked reading of dropped files. |
| `check_for_update`, `install_update` | Checks GitHub Releases for newer SemVer tags, verifies SHA-256, and updates in place. |

### Shell events
- `shell:changed`: Emitted when the pill moves or displays change (`ShellInfo`).
- `main:shown`: Sent to the main window right before it appears.
- `welcome:closed`: Emitted when the welcome tour closes.
- `courier:sync`: Syncs session and theme state between `pill` and `main` windows.
- `update:progress`: `{ downloaded, total }` while `install_update` downloads a release.

## REST and WebSocket

These have their own page: the [API reference](/dev/api).

## Transfer states

Every transfer is in exactly one of these states.

<StateMachine />

| From | To |
|---|---|
| `pending` | `accepted`, `declined`, `expired`, `cancelled`, `failed` |
| `accepted` | `transferring`, `cancelled`, `failed` |
| `transferring` | `completed`, `cancelled`, `failed` |

The rest are final.
