import { DirectTransferController } from './controller';
import { fetchIceServers } from './ice';
import { WebSocketSignalingClient } from './signaling';

export interface LiveTransferHandle {
  controller: DirectTransferController;
  signaling: WebSocketSignalingClient;
  dispose: () => void;
}

/**
 * Connects a live DirectTransferController when `VITE_SERVER_URL`,
 * `VITE_USER_ID`, and `VITE_JWT_TOKEN` are configured.
 * Returns `null` in demo/offline preview mode.
 */
export function createLiveTransferController(): LiveTransferHandle | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const baseUrl = env?.VITE_SERVER_URL;
  const userId = env?.VITE_USER_ID;
  const authToken = env?.VITE_JWT_TOKEN;

  if (!baseUrl || !userId || !authToken) {
    return null;
  }

  const signaling = new WebSocketSignalingClient({ baseUrl, authToken });
  const controller = new DirectTransferController({
    userId,
    signaling,
    fetchIceServers: () => fetchIceServers({ baseUrl, authToken }),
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
