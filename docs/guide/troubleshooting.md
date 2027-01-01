---
description: Fixes for connection, delivery, and install problems in Courier.
---

# Troubleshooting

Find what you are seeing, then try the fix under it.

## Connecting

### Courier could not reach the server

Check your internet connection, then wait about 30 seconds. A server on a free plan goes to sleep when nobody is using it and needs a moment to wake up.

### I cannot find someone's username

Lookup needs the exact name, all in lowercase. Ask them to copy it from their app. You also get no result if one of you has blocked the other.

### Someone looks offline, but they are using their computer

The green dot means Courier is open and signed in. Ask them to check both. A session ends after 7 days, so they may need to sign in again.

## Sending

### It stays on Connecting

Courier tries a direct connection for 12 seconds, then the relay. If neither works, one of the two networks is probably blocking both. Try a phone hotspot on either side.

### The file is too large for offline delivery

Files that have to wait are limited to 1 GB unless your server allows more. Send it while you are both online, where Courier sets no limit.

### The transfer stopped halfway

Open **Files** and choose **Resume**. If Courier was restarted since, choose the original file again and resend it.

### The checksum did not match

The file changed on the way, so Courier threw it out. Ask for it again.

## Receiving

### The Accept button says Blocked

The [file firewall](/guide/file-safety) stopped it. Press **Inspect** to see why. If you were expecting the file, check with the sender before you change the level in Settings.

### Where did my file go?

Your **Downloads** folder. If the name was already taken, look for a number at the end, such as `photo (1).jpg`.

## Installing

### Windows says it protected your PC

This is SmartScreen, which warns about new or unsigned installers. If you got the file from the [download page](/releases), choose **More info**, then **Run anyway**.

### Android will not install an update

Android refuses an update signed with a different key. Uninstall Courier, then install the new `.apk`. You will need to sign in again, and files that were waiting for that phone can no longer be opened on it.

## Still stuck?

[Open an issue on GitHub](https://github.com/Varited/Courier/issues) with your system, your Courier version from **Settings → Updates**, and what you saw.
