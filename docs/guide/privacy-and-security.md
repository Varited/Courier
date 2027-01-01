---
description: What Courier encrypts, what the server can see, and what leaves your device.
---

# Privacy and security

The server helps your devices find each other. It is not able to read your files.

## What the server knows

| | Can the server see it? |
|---|---|
| What is inside your files | No |
| File name, size, and type | Yes |
| Who you send to, and when | Yes |
| Your email address | Yes. Other users cannot. |
| Your password | Only a bcrypt hash is stored |
| Your approximate location | Yes. See [location](#location). |

## Encryption

**Direct and relay.** Data is encrypted between the two devices by WebRTC. A relay passes it on without being able to read it.

**Offline.** Your device encrypts the file with AES-256-GCM under a new key. That key is then sealed for each of the recipient's devices, using the public key each device registered.

::: info The one thing you trust the server with
The server hands out those public keys, so you rely on it to hand out the right ones. If you need to remove that trust, [run your own server](/dev/self-hosting).
:::

## Location

The map on the Home screen shows roughly where people are. To place you, Courier looks up your IP address with [GeoJS](https://www.geojs.io), an outside service, and gets back an approximate position and city. If the lookup fails, it guesses from your time zone.

Your position is sent to the Courier server, which passes it on to other people using Courier. There is no setting to turn this off yet.

## The AI assistant

The AI assistant is **on by default**, and only does something if your server has an AI provider set up. When you ask it to inspect or rename a file, or when a transfer fails, Courier may send:

- the file name, size, and type
- a short text sample, up to 2,000 characters
- the error message, for a failed transfer

This goes through the Courier server to the AI provider. The whole file is never sent. To keep everything on your device, turn off **Settings → AI assistant**.

## Your account

- Sessions end after 7 days, or as soon as you sign that device out.
- Only people you have accepted can send you files. The server checks this on every transfer.
- Blocked people cannot look you up, contact you, or send you anything.
