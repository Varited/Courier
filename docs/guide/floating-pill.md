# The Floating Pill

The floating pill sits on your screen so you can send or accept a file without opening a full window.

## Platform behavior

| Platform | Behavior |
|---|---|
| **macOS** | Uses native Liquid Glass or vibrancy and tucks beside the notch or top edge. |
| **Windows** | Docks to the taskbar by default. Drag it off to float anywhere, or drop it back to dock. |
| **Linux** | Floats above windows, with a solid fallback if no compositor is running. |
| **Android** | Renders as an in-app bar above the bottom navigation. |

Desktop builds remember the pill's last position across restarts.

## Pill states

- **Idle:** Compact pill with the plane icon and online indicator.
- **Expanded:** Shows online connections, recent activity, and a shortcut to the main window.
- **Drop:** Opens when you drag one or more files onto the pill.
- **Send to:** Lists online connections first so you can pick one or more recipients.
- **Transferring:** Shows progress, speed, ETA, and a cancel button. Collapsing the pill does not stop a transfer.
- **For you:** Shows incoming requests with sender, file name, size, safety check status, and **Accept** / **Decline** buttons.
- **Delivered / On hold:** Confirms delivery with an **Open location** button, or notes that an offline copy is waiting for the recipient.
