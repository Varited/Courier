# Hybrid & Offline Delivery

Courier picks the fastest available route for each transfer automatically.

## 1. Direct (WebRTC)

When both people are online, the server introduces their devices over WebSockets. They exchange ICE candidates and open a direct WebRTC DataChannel.

- File chunks go straight from sender to receiver.
- The server does not handle file bytes.

## 2. Relay (TURN)

If a firewall or symmetric NAT blocks a direct connection, Courier automatically retries through an encrypted TURN relay. Transfers stay end-to-end encrypted.

## 3. Offline delivery (7-day hold)

If the recipient has no device online:

1. Your device fetches the recipient's registered device public keys.
2. It encrypts the file locally and seals the file key for each of their devices.
3. The encrypted payload is uploaded to temporary S3-compatible storage.
4. When the recipient comes online, they get a request and can accept or decline.

::: warning Temporary storage
Offline files expire after **7 days** and are deleted automatically if not collected or if declined.
:::
