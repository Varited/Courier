import type {
  DataChannelLike,
  PeerConnectionLike,
  SignalingEnvelope,
  SignalingTransport,
} from '../../lib/transfer/types';

export class FakeClock {
  nowMs: number;

  constructor(initialMs = 1_700_000_000_000) {
    this.nowMs = initialMs;
  }

  now = (): number => this.nowMs;

  advance(ms: number): void {
    this.nowMs += ms;
  }
}

export class FakeSignalingBus {
  private readonly peers = new Map<string, Set<(msg: SignalingEnvelope) => void>>();
  public readonly history: Array<{ from: string; message: SignalingEnvelope }> = [];

  createTransport(userId: string): SignalingTransport {
    const listeners = new Set<(msg: SignalingEnvelope) => void>();
    this.peers.set(userId, listeners);

    return {
      send: (message: SignalingEnvelope) => {
        this.history.push({ from: userId, message });
        const target = this.resolveRecipient(userId, message);
        for (const [peerId, peerListeners] of this.peers.entries()) {
          if (target !== undefined) {
            if (peerId === target) {
              const outbound = this.stampSender(userId, message);
              for (const fn of [...peerListeners]) fn(outbound);
            }
          } else if (peerId !== userId) {
            const outbound = this.stampSender(userId, message);
            for (const fn of [...peerListeners]) fn(outbound);
          }
        }
      },
      onMessage: (handler: (msg: SignalingEnvelope) => void) => {
        listeners.add(handler);
        return () => {
          listeners.delete(handler);
        };
      },
      close: () => {
        listeners.clear();
        this.peers.delete(userId);
      },
    };
  }

  private resolveRecipient(senderId: string, msg: SignalingEnvelope): string | undefined {
    if (msg.event === 'transfer:request' || msg.event === 'rtc:signal') {
      return msg.data.to_user;
    }
    // For test simplicity, route transfer:response / transfer:status to the other peer
    for (const peerId of this.peers.keys()) {
      if (peerId !== senderId) return peerId;
    }
    return undefined;
  }

  private stampSender(senderId: string, msg: SignalingEnvelope): SignalingEnvelope {
    if (msg.event === 'transfer:request') {
      return {
        event: 'transfer:request',
        data: { ...msg.data, from_user: senderId },
      };
    }
    if (msg.event === 'rtc:signal') {
      return {
        event: 'rtc:signal',
        data: { ...msg.data, from_user: senderId },
      };
    }
    return msg;
  }
}

export class FakeDataChannel implements DataChannelLike {
  readonly label: string;
  binaryType: BinaryType = 'arraybuffer';
  readyState: RTCDataChannelState = 'connecting';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;

  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onbufferedamountlow: ((ev: Event) => void) | null = null;

  public peer?: FakeDataChannel;
  public readonly sent: Array<string | ArrayBuffer | Uint8Array> = [];
  public closed = false;
  public autoDeliver = true;
  public simulateBackpressureBytes = 0;
  public deferFlush = false;
  private pendingDeliveries: Array<() => void> = [];

  constructor(label: string) {
    this.label = label;
  }

  open(): void {
    if (this.readyState === 'open' || this.closed) return;
    this.readyState = 'open';
    this.onopen?.(new Event('open'));
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== 'open') {
      throw new Error(`Cannot send on DataChannel in state ${this.readyState}`);
    }
    const byteLength =
      typeof data === 'string'
        ? data.length
        : data instanceof ArrayBuffer
          ? data.byteLength
          : data.byteLength;

    let copied: string | ArrayBuffer;
    if (typeof data === 'string') {
      copied = data;
      this.sent.push(data);
    } else if (data instanceof ArrayBuffer) {
      copied = data.slice(0);
      this.sent.push(copied);
    } else {
      const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const clone = view.slice();
      copied = clone.buffer;
      this.sent.push(clone);
    }

    if (this.simulateBackpressureBytes > 0) {
      this.bufferedAmount += byteLength;
    }

    const deliver = () => {
      if (this.peer && this.peer.readyState === 'open' && !this.peer.closed) {
        this.peer.onmessage?.({ data: copied } as MessageEvent);
      }
    };

    if (this.deferFlush) {
      this.pendingDeliveries.push(deliver);
    } else if (this.autoDeliver) {
      deliver();
    }
  }

  drainBufferTo(amount: number): void {
    const prev = this.bufferedAmount;
    this.bufferedAmount = Math.max(0, amount);
    if (prev > this.bufferedAmountLowThreshold && this.bufferedAmount <= this.bufferedAmountLowThreshold) {
      this.onbufferedamountlow?.(new Event('bufferedamountlow'));
    }
  }

  flushPending(): void {
    const queue = this.pendingDeliveries.splice(0);
    for (const fn of queue) fn();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 'closed';
    this.pendingDeliveries.length = 0;
    this.onclose?.(new Event('close'));
  }

  emitError(message = 'channel error'): void {
    const ev = new Event('error');
    Object.assign(ev, { message });
    this.onerror?.(ev);
  }
}

export class FakePeerConnection implements PeerConnectionLike {
  static lastCreated: FakePeerConnection[] = [];

  static reset(): void {
    FakePeerConnection.lastCreated = [];
  }

  readonly config: RTCConfiguration;
  connectionState: RTCPeerConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;

  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  onconnectionstatechange: ((ev: Event) => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;

  public closed = false;
  public createdChannels: FakeDataChannel[] = [];
  public addedCandidates: RTCIceCandidateInit[] = [];
  public peer?: FakePeerConnection;
  public autoConnect = true;

  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePeerConnection.lastCreated.push(this);
  }

  createDataChannel(label: string): DataChannelLike {
    const local = new FakeDataChannel(label);
    this.createdChannels.push(local);

    if (this.peer) {
      const remote = new FakeDataChannel(label);
      local.peer = remote;
      remote.peer = local;
      this.peer.createdChannels.push(remote);
      queueMicrotask(() => {
        if (this.closed || this.peer?.closed) return;
        this.peer?.ondatachannel?.({ channel: remote } as unknown as RTCDataChannelEvent);
        if (this.autoConnect) {
          this.setConnectionState('connected');
          this.peer?.setConnectionState('connected');
          remote.open();
          local.open();
        }
      });
    }
    return local;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'v=0\r\nfake-offer' };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'v=0\r\nfake-answer' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
    // Emit a synthetic ICE candidate when local offer/answer is set
    queueMicrotask(() => {
      if (this.closed) return;
      this.onicecandidate?.({
        candidate: {
          candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
          toJSON() {
            return {
              candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host',
              sdpMid: '0',
              sdpMLineIndex: 0,
            };
          },
        } as RTCIceCandidate,
      } as RTCPeerConnectionIceEvent);
    });
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(candidate);
  }

  setConnectionState(state: RTCPeerConnectionState): void {
    this.connectionState = state;
    this.onconnectionstatechange?.(new Event('connectionstatechange'));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.connectionState = 'closed';
    this.signalingState = 'closed';
    for (const dc of this.createdChannels) dc.close();
  }
}

export function createBinarySource(
  name: string,
  bytes: Uint8Array,
  type = 'application/octet-stream',
) {
  return {
    name,
    size: bytes.byteLength,
    type,
    slice(start: number, end: number) {
      const sliced = bytes.slice(start, end);
      return {
        async arrayBuffer() {
          return sliced.buffer.slice(sliced.byteOffset, sliced.byteOffset + sliced.byteLength);
        },
      };
    },
  };
}

/** jsdom's `Blob` has no `arrayBuffer`, and Node's `Response` does not know it. */
export function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
