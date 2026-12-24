import { DirectTransferController } from './controller';
import { fetchIceServers } from './ice';
import { OfflineDelivery } from './offline';
import { WebSocketSignalingClient } from './signaling';

export interface LiveTransferHandle {
  controller: DirectTransferController;
  signaling: WebSocketSignalingClient;
  dispose: () => void;
}

export interface LiveCredentials {
  baseUrl: string;
  userId: string;
  authToken: string;
}

/**
 * Connects a live DirectTransferController.
 *
 * Credentials passed explicitly (from a signed-in session) win over the
 * `VITE_SERVER_URL` / `VITE_USER_ID` / `VITE_JWT_TOKEN` env fallbacks.
 * Returns `null` when no credentials are available (demo/offline preview mode).
 */
export function createLiveTransferController(
  credentials?: Partial<LiveCredentials>,
): LiveTransferHandle | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const baseUrl = credentials?.baseUrl ?? env?.VITE_SERVER_URL;
  const userId = credentials?.userId ?? env?.VITE_USER_ID;
  const authToken = credentials?.authToken ?? env?.VITE_JWT_TOKEN;

  if (!baseUrl || !userId || !authToken) {
    return null;
  }

  const offline = new OfflineDelivery({ userId });
  const signaling = new WebSocketSignalingClient({
    baseUrl,
    authToken,
    reconnect: true,
    onOpen: () => {
      offline.register().catch((err) => {
        console.warn('[courier] files cannot wait for this device yet:', err);
      });
    },
  });
  const controller = new DirectTransferController({
    userId,
    signaling,
    fetchIceServers: () => fetchIceServers({ baseUrl, authToken }),
    offline,
  });

  void signaling.connect().catch((err) => {
    console.warn('[courier] live signaling connection failed:', err);
  });

  return {
    controller,
    signaling,
    dispose: () => {
      controller.dispose();
      signaling.close();
    },
  };
}
