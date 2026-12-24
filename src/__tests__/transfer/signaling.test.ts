import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  buildSignalingWsUrl,
  WebSocketSignalingClient,
} from '../../lib/transfer/signaling';
import type { SignalingEnvelope } from '../../lib/transfer/types';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closed = false;

  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = 1; // OPEN
    this.onopen?.();
  }

  send(data: string): void {
    this.sent.push(data);
  }

  receive(obj: unknown): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }

  close(): void {
    this.closed = true;
    this.readyState = 3; // CLOSED
    this.onclose?.({ code: 1000, reason: 'normal' });
  }
}

describe('WebSocketSignalingClient', () => {
  it('builds ws/wss signaling URL with encoded JWT token query param', () => {
    expect(buildSignalingWsUrl('https://courier.onrender.com', 'a.b.c')).toBe(
      'wss://courier.onrender.com/ws?token=a.b.c',
    );
    expect(buildSignalingWsUrl('http://localhost:8080/', 'tok+1')).toBe(
      'ws://localhost:8080/ws?token=tok%2B1',
    );
  });

  it('queues outbound messages until connected and dispatches Offer/Answer/ICE/Accept/Decline/Cancel', async () => {
    FakeWebSocket.instances = [];
    const client = new WebSocketSignalingClient({
      baseUrl: 'https://courier.onrender.com',
      authToken: 'jwt-123',
      webSocketFactory: (url) => new FakeWebSocket(url) as unknown as WebSocket,
    });

    const received: SignalingEnvelope[] = [];
    const unsubscribe = client.onMessage((msg) => received.push(msg));

    const connectPromise = client.connect();
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe('wss://courier.onrender.com/ws?token=jwt-123');

    client.send({
      event: 'transfer:request',
      data: {
        transfer_id: 'tr-1',
        to_user: 'bob',
        file_name: 'doc.pdf',
        file_size: 2048,
        route: 'direct',
        mime_type: 'application/pdf',
      },
    });
    expect(ws.sent).toHaveLength(0);

    ws.open();
    await connectPromise;
    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0])).toMatchObject({
      event: 'transfer:request',
      data: { transfer_id: 'tr-1', to_user: 'bob' },
    });

    const events: SignalingEnvelope[] = [
      { event: 'transfer:response', data: { transfer_id: 'tr-1', accepted: true } },
      {
        event: 'rtc:signal',
        data: {
          transfer_id: 'tr-1',
          from_user: 'bob',
          payload: { type: 'answer', sdp: 'v=0\r\nans' },
        },
      },
      {
        event: 'rtc:signal',
        data: {
          transfer_id: 'tr-1',
          from_user: 'bob',
          payload: {
            type: 'ice-candidate',
            candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
          },
        },
      },
      {
        event: 'transfer:status',
        data: { transfer_id: 'tr-1', state: 'cancelled', bytes_transferred: 512, reason: 'abort' },
      },
    ];

    for (const evt of events) ws.receive(evt);
    expect(received).toEqual(events);

    unsubscribe();
    ws.receive({ event: 'transfer:response', data: { transfer_id: 'tr-1', accepted: false } });
    expect(received).toHaveLength(4);

    client.close();
    expect(ws.closed).toBe(true);
  });

  it('ignores malformed JSON frames without throwing', async () => {
    FakeWebSocket.instances = [];
    const onError = vi.fn();
    const client = new WebSocketSignalingClient({
      baseUrl: 'http://localhost:8080',
      authToken: 'jwt',
      onError,
      webSocketFactory: (url) => new FakeWebSocket(url) as unknown as WebSocket,
    });
    const p = client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    await p;

    ws.onmessage?.({ data: '{not-valid-json' });
    expect(onError).toHaveBeenCalledTimes(1);
    client.close();
  });
});

describe('getting back after the connection is lost', () => {
  afterEach(() => void vi.useRealTimers());

  const setup = (reconnect = true) => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    const onOpen = vi.fn();
    const client = new WebSocketSignalingClient({
      baseUrl: 'https://courier.test',
      authToken: 'jwt',
      reconnect,
      onOpen,
      webSocketFactory: (url) => new FakeWebSocket(url) as unknown as WebSocket,
    });
    const sockets = FakeWebSocket.instances;
    void client.connect().catch(() => undefined);
    return { client, sockets, onOpen, newest: () => sockets[sockets.length - 1] };
  };

  it('tries again, more and more slowly, and starts afresh once it worked', async () => {
    const { sockets, newest, onOpen, client } = setup();
    newest().open();
    expect(onOpen).toHaveBeenCalledTimes(1);
    const waits: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const before = sockets.length;
      newest().close();
      let waited = 0;
      while (sockets.length === before) {
        await vi.advanceTimersByTimeAsync(250);
        waited += 250;
      }
      waits.push(waited);
    }
    expect(waits[0]).toBeLessThanOrEqual(1500);
    expect(waits[3]).toBeGreaterThan(waits[0]);
    expect(Math.max(...waits)).toBeLessThanOrEqual(37_750);

    // What was said meanwhile is not lost.
    client.send({ event: 'transfer:response', data: { transfer_id: 't', accepted: true } });
    newest().open();
    expect(newest().sent).toHaveLength(1);
    expect(onOpen).toHaveBeenCalledTimes(2);
    const count = sockets.length;
    newest().close();
    await vi.advanceTimersByTimeAsync(1500);
    expect(sockets).toHaveLength(count + 1);
    client.close();
  });

  it('tries at once when the computer is online again', async () => {
    const { sockets, newest, client } = setup();
    newest().open();
    newest().close();
    window.dispatchEvent(new Event('online'));
    expect(sockets).toHaveLength(2);
    client.close();
  });

  it('stays away after close, and when nobody asked for it', async () => {
    const closed = setup();
    closed.newest().open();
    closed.client.close();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(closed.sockets).toHaveLength(1);
    const plain = setup(false);
    plain.newest().open();
    plain.newest().close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(plain.sockets).toHaveLength(1);
  });
});
