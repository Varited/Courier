import type { SignalingEnvelope, SignalingTransport } from './types';

export interface WebSocketSignalingOptions {
  baseUrl: string;
  authToken: string;
  webSocketFactory?: (url: string) => WebSocket;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
  /** Runs every time the socket opens, reconnections included. */
  onOpen?: () => void;
  /** Keep trying to get back whenever the connection is lost. */
  reconnect?: boolean;
}

const RETRY_FIRST_MS = 1000;
const RETRY_LONGEST_MS = 30_000;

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
  private readonly onOpen?: () => void;
  private readonly reconnect: boolean;
  private socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryMs = RETRY_FIRST_MS;
  private closed = false;

  constructor(options: WebSocketSignalingOptions) {
    this.url = buildSignalingWsUrl(options.baseUrl, options.authToken);
    this.wsFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.onError = options.onError;
    this.onClose = options.onClose;
    this.onOpen = options.onOpen;
    this.reconnect = options.reconnect ?? false;
    if (this.reconnect) globalThis.addEventListener?.('online', this.retryNow);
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
        this.retryMs = RETRY_FIRST_MS;
        this.flushQueue();
        this.onOpen?.();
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
        if (this.socket === ws) this.socket = null;
        this.onClose?.(event);
        this.retryLater();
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

  private readonly retryNow = () => {
    if (this.closed || this.socket) return;
    clearTimeout(this.retryTimer);
    void this.connect().catch(() => undefined);
  };

  private retryLater(): void {
    if (!this.reconnect || this.closed) return;
    clearTimeout(this.retryTimer);
    // Not all at the same moment, when it was the server that went away.
    this.retryTimer = setTimeout(this.retryNow, this.retryMs * (0.75 + Math.random() / 2));
    this.retryMs = Math.min(RETRY_LONGEST_MS, this.retryMs * 2);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retryTimer);
    if (this.reconnect) globalThis.removeEventListener?.('online', this.retryNow);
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
