---
title: Delivery routes
description: How Courier chooses between direct, relay, and offline delivery.
---

# Delivery routes

There are three ways a file can travel. Courier picks one, and shows you which.

<RouteExplorer />

## Compare them

| | Direct | Relay | Offline |
|---|---|---|---|
| **Used when** | You are both online | The direct path is blocked | They have no device online |
| **File passes through** | Nothing in between | A TURN relay | Temporary storage |
| **Encryption** | WebRTC (DTLS) | WebRTC (DTLS) | AES-256-GCM, on your device |
| **Size limit** | None set by Courier | None set by Courier | 1 GB by default |

## How the choice is made

<div class="steps">

1. Every transfer starts as **direct**. The server passes connection details between the two devices.
2. If nothing connects within 12 seconds, Courier starts over once and forces the **relay**.
3. If the server reports that the person is **offline**, the same transfer goes through storage instead.

</div>

The label you see is the path the data really takes. If the network quietly chooses a relay, the label says **Relay**.

## What happens to an offline file

Your device encrypts the file with a new key, then locks that key separately for each of the recipient's devices. Only the encrypted result is uploaded.

When they are back online, they get the request as usual. The stored copy is deleted once they collect it, decline it, or 7 days pass. You can also take it back before then.

::: warning Not a backup
Storage is only a stop along the way. Keep your own copy of anything you send.
:::
