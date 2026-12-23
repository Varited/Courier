import type { SignalingEnvelope, SignalingTransport } from './types';

export interface WebSocketSignalingOptions {
  baseUrl: string;
  authToken: string;
  webSocketFactory?: (url: string) => WebSocket;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
}

/**
 * Converts an HTTP(S) Courier API base URL into the `/ws?token=...` WebSocket URL.
 */
export function buildSignalingWsUrl(baseUrl: string, authToken: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  const wsBase = normalized.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
  const encodedToken = encodeURIComponent(authToken);
  return `${wsBase}/ws?token=${encodedToken}`;
}

/**
 * Pure WebSocket signaling client matching `docs/contracts.md` (`/ws`).
 * Queues messages sent before the socket opens and flushes them in FIFO order.
 */
export class WebSocketSignalingClient implements SignalingTransport {
  private readonly url: string;
  private readonly wsFactory: (url: string) => WebSocket;
  private readonly onError?: (error: Error) => void;
  private readonly onClose?: (event: CloseEvent) => void;
  private readonly handlers = new Set<(message: SignalingEnvelope) => void>();
  private readonly outboundQueue: string[] = [];
  private socket: WebSocket | null = null;

  constructor(options: WebSocketSignalingOptions) {
    this.url = buildSignalingWsUrl(options.baseUrl, options.authToken);
    this.wsFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.onError = options.onError;
    this.onClose = options.onClose;
  }

  connect(): Promise<void> {
    if (this.socket && this.socket.readyState === 1) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const ws = this.wsFactory(this.url);
      this.socket = ws;
      let settled = false;

      ws.onopen = () => {
        settled = true;
        this.flushQueue();
        resolve();
      };

      ws.onmessage = (event: MessageEvent) => {
        const raw = typeof event.data === 'string' ? event.data : '';
        try {
          const parsed = JSON.parse(raw) as SignalingEnvelope;
          if (!parsed || typeof parsed !== 'object' || !('event' in parsed) || !('data' in parsed)) {
            throw new Error('Signaling frame missing event/data envelope');
          }
          for (const handler of [...this.handlers]) {
            handler(parsed);
          }
        } catch (err) {
          this.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      };

      ws.onerror = () => {
        const err = new Error('WebSocket signaling error');
        this.onError?.(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      ws.onclose = (event: CloseEvent) => {
        this.socket = null;
        this.onClose?.(event);
        if (!settled) {
          settled = true;
          reject(new Error(`WebSocket closed before opening (code ${event.code})`));
        }
      };
    });
  }

  send(message: SignalingEnvelope): void {
    const encoded = JSON.stringify(message);
    if (this.socket && this.socket.readyState === 1) {
      this.socket.send(encoded);
      return;
    }
    this.outboundQueue.push(encoded);
  }

  onMessage(handler: (message: SignalingEnvelope) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.outboundQueue.length = 0;
    this.handlers.clear();
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  private flushQueue(): void {
    if (!this.socket || this.socket.readyState !== 1) return;
    while (this.outboundQueue.length > 0) {
      const next = this.outboundQueue.shift();
      if (next !== undefined) {
        this.socket.send(next);
      }
    }
  }
}
