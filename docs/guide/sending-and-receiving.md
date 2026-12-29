# Sending & Receiving Files

## Sending

1. Drag one or more files onto the floating pill, or start a send from the main window.
2. Pick one or more recipients.
3. If they are online, they receive a request right away. If they are offline, Courier encrypts and holds the file for up to 7 days (up to 1 GiB by default).

## Receiving

1. A desktop notification and red pill indicator alert you to incoming files.
2. Review the sender, file name, size, and safety check result.
3. Click **Accept** or **Decline**.

Accepted files save to your **Downloads** folder. Courier never overwrites an existing file; duplicate names are numbered automatically. Click **Open location** after delivery to reveal the file in your file manager.

## File safety checks

Courier inspects incoming filenames and metadata locally before you accept:

- **Strict:** Blocks executables, scripts, and disguised double-extensions (such as `invoice.pdf.exe`).
- **Balanced (Default):** Warns on risky file types while letting you decide.
- **Off:** Disables file-type warnings.

Change this anytime in **Settings → File safety**.
