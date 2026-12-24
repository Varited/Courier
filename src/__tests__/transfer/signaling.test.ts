import { describe, it, expect, vi } from 'vitest';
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
