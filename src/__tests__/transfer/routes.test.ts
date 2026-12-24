import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DirectTransferController } from '../../lib/transfer/controller';
import { routeFromStats } from '../../lib/transfer/ice';
import type { RtcSignalData, SignalingEnvelope, TransferControllerEvents } from '../../lib/transfer/types';
import { createBinarySource, FakeDataChannel, FakePeerConnection, FakeSignalingBus } from './mocks';

const STUN = { urls: 'stun:stun.example.com' };
const TURN = { urls: ['turn:turn.example.com:80'], username: 'u', credential: 'p' };

type Way = 'opens' | 'fails' | 'hangs';

/** Two computers, and a network that decides which kinds of connection work. */
function setup(network: { direct: Way; relay: Way }, options: { turn?: boolean; relayed?: boolean } = {}) {
  const bus = new FakeSignalingBus();
  const newest: Record<string, Peer> = {};
  const made: Peer[] = [];

  class Peer extends FakePeerConnection {
    constructor(
      readonly owner: string,
      config: RTCConfiguration,
    ) {
      super(config);
      this.autoConnect = false;
      newest[owner] = this;
      made.push(this);
    }

    override async setRemoteDescription(description: RTCSessionDescriptionInit) {
      await super.setRemoteDescription(description);
      if (description.type !== 'answer') return;
      const other = newest.bob;
      const way = this.config.iceTransportPolicy === 'relay' ? network.relay : network.direct;
      if (way === 'hangs') return;
      setTimeout(() => {
        if (this.closed || other.closed) return;
        this.setConnectionState(way === 'opens' ? 'connected' : 'failed');
        if (way === 'fails') {
          if (!other.closed) other.setConnectionState('failed');
          return;
        }
        other.setConnectionState('connected');
        const local = this.createdChannels.at(-1)!;
        const remote = new FakeDataChannel(local.label);
        local.peer = remote;
        remote.peer = local;
        other.createdChannels.push(remote);
        other.ondatachannel?.({ channel: remote } as unknown as RTCDataChannelEvent);
        remote.open();
        local.open();
      }, 50);
    }

    async getStats() {
      const kind = options.relayed ? 'relay' : 'host';
      return new Map<string, unknown>([
        ['T', { type: 'transport', selectedCandidatePairId: 'P' }],
        ['P', { type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R' }],
        ['L', { type: 'local-candidate', candidateType: kind }],
        ['R', { type: 'remote-candidate', candidateType: 'srflx' }],
      ]) as unknown as RTCStatsReport;
    }
  }

  const fetchIceServers = vi.fn(async () => (options.turn === false ? [STUN] : [STUN, TURN]));
  const person = (userId: string) =>
    new DirectTransferController({
      userId,
      signaling: bus.createTransport(userId),
      fetchIceServers,
      peerConnectionFactory: (config) => new Peer(userId, config),
    });
  const alice = person('alice');
  const bob = person('bob');
  let received: Uint8Array | undefined;
  const errors: Record<string, string[]> = { alice: [], bob: [] };
  bob.on('incoming', ({ transferId }) => void bob.acceptTransfer(transferId));
  bob.on('complete', ({ data }) => {
    received = data;
  });
  alice.on('error', ({ message }) => errors.alice.push(message));
  bob.on('error', ({ message }) => errors.bob.push(message));
  const statuses = () =>
    bus.history.flatMap(({ from, message }) =>
      message.event === 'transfer:status' ? [[from, message.data.state, message.data.route]] : [],
    );
  return { bus, alice, bob, made, fetchIceServers, errors, statuses, received: () => received };
}

const FILE = new Uint8Array(40_000).map((_, i) => i % 251);
const send = (alice: DirectTransferController) =>
  alice.initiateTransfer({ toUserId: 'bob', transferId: 't', file: createBinarySource('a.bin', FILE) });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the route a transfer takes', () => {
  it('is direct when the two can reach each other, and everyone is told', async () => {
    const { alice, bob, made, statuses, received } = setup({ direct: 'opens', relay: 'opens' });
    await send(alice);
    await vi.advanceTimersByTimeAsync(3000);
    // Checksums are made on real threads, which do not follow the fake clock.
    await vi.waitFor(() => expect(received()).toEqual(FILE));
    expect(made).toHaveLength(2);
    expect(alice.getTransfer('t')?.route).toBe('direct');
    expect(bob.getTransfer('t')?.route).toBe('direct');
    // In this order, or the server would not take the second.
    await vi.waitFor(() => expect(statuses()).toHaveLength(2));
    expect(statuses()).toEqual([
      ['alice', 'transferring', 'direct'],
      ['alice', 'completed', undefined],
    ]);
  });

  it('is relay when ICE picked the relay by itself', async () => {
    const { alice, bob, received } = setup({ direct: 'opens', relay: 'opens' }, { relayed: true });
    await send(alice);
    await vi.advanceTimersByTimeAsync(3000);
    await vi.waitFor(() => expect(received()).toEqual(FILE));
    expect(alice.getTransfer('t')?.route).toBe('relay');
    expect(bob.getTransfer('t')?.route).toBe('relay');
  });
});

describe('falling back to the relay', () => {
  it.each(['fails', 'hangs'] as const)('sends the file through TURN when a direct connection %s', async (direct) => {
    const { alice, bob, made, bus, fetchIceServers, errors, received, statuses } = setup({ direct, relay: 'opens' });
    const routes: TransferControllerEvents['route'][] = [];
    alice.on('route', (event) => routes.push(event));
    await send(alice);
    await vi.advanceTimersByTimeAsync(16_000);

    await vi.waitFor(() => expect(received()).toEqual(FILE));
    await vi.waitFor(() => expect(alice.getTransfer('t')?.state).toBe('completed'));
    expect(errors).toEqual({ alice: [], bob: [] });
    expect(routes[0]).toEqual({ transferId: 't', route: 'relay' });
    expect(alice.getTransfer('t')).toMatchObject({ route: 'relay', state: 'completed' });
    expect(bob.getTransfer('t')).toMatchObject({ route: 'relay', state: 'completed' });
    expect(statuses()[0]).toEqual(['alice', 'transferring', 'relay']);

    // One new connection each, with new credentials, and the old ones closed.
    expect(made.map((pc) => [pc.owner, pc.config.iceTransportPolicy])).toEqual([
      ['bob', undefined],
      ['alice', undefined],
      ['alice', 'relay'],
      ['bob', undefined],
    ]);
    expect(made.slice(0, 2).every((pc) => pc.closed)).toBe(true);
    expect(fetchIceServers).toHaveBeenCalledTimes(4);
    const signals = bus.history.flatMap(({ message }) => (message.event === 'rtc:signal' ? [message.data] : []));
    const attempts = (type: string) => signals.filter((s) => s.payload.type === type).map((s) => s.payload.attempt);
    expect(attempts('offer')).toEqual([undefined, 2]);
    expect(attempts('answer')).toEqual([undefined, 2]);
  });

  it('ignores what still trickles in from the first attempt', async () => {
    const { alice, bob, made } = setup({ direct: 'hangs', relay: 'hangs' });
    await send(alice);
    await vi.advanceTimersByTimeAsync(13_000);
    expect(made).toHaveLength(4);
    const late = (payload: RtcSignalData['payload']): SignalingEnvelope => ({
      event: 'rtc:signal',
      data: { transfer_id: 't', payload },
    });
    const [relayAlice, relayBob] = made.slice(2);
    const before = [relayAlice.addedCandidates.length, relayBob.addedCandidates.length];
    alice.handleRemoteMessage(late({ type: 'ice-candidate', candidate: { candidate: 'old' } }));
    bob.handleRemoteMessage(late({ type: 'ice-candidate', candidate: { candidate: 'old' } }));
    alice.handleRemoteMessage(late({ type: 'answer', sdp: 'old' }));
    bob.handleRemoteMessage(late({ type: 'offer', sdp: 'old' }));
    await vi.advanceTimersByTimeAsync(10);
    expect([relayAlice.addedCandidates.length, relayBob.addedCandidates.length]).toEqual(before);
    expect(relayAlice.remoteDescription?.sdp).not.toBe('old');
    expect(relayBob.remoteDescription?.sdp).not.toBe('old');
    expect(made).toHaveLength(4);
  });

  it.each(['fails', 'hangs'] as const)('gives up on both sides, once, when the relay %s too', async (relay) => {
    const { alice, bob, made, errors } = setup({ direct: 'fails', relay });
    await send(alice);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(alice.getTransfer('t')?.state).toBe('failed');
    expect(bob.getTransfer('t')?.state).toBe('failed');
    expect(errors.alice).toEqual(['The two devices could not connect, not even through the relay.']);
    expect(errors.bob).toHaveLength(1);
    expect(made).toHaveLength(4);
    expect(made.every((pc) => pc.closed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('has nothing to fall back to without a TURN server', async () => {
    const { alice, bob, made } = setup({ direct: 'fails', relay: 'opens' }, { turn: false });
    await send(alice);
    await vi.advanceTimersByTimeAsync(1000);
    expect(alice.getTransfer('t')).toMatchObject({ state: 'failed', route: 'direct' });
    expect(bob.getTransfer('t')?.state).toBe('failed');
    expect(made).toHaveLength(2);
  });

  it('does not start over once bytes have gone', async () => {
    const { alice, bob, made } = setup({ direct: 'opens', relay: 'opens' });
    const big = createBinarySource('big.bin', new Uint8Array(4_000_000));
    alice.on('progress', ({ bytesTransferred }) => {
      if (bytesTransferred > 100_000) made[1].setConnectionState('failed');
    });
    await alice.initiateTransfer({ toUserId: 'bob', transferId: 't', file: big });
    await vi.advanceTimersByTimeAsync(3000);
    expect(alice.getTransfer('t')?.state).toBe('failed');
    expect(bob.getTransfer('t')?.state).toBe('failed');
    expect(made).toHaveLength(2);
  });
});

describe('two windows on one computer', () => {
  it('only the one that accepted answers the offer, and the other stops asking', async () => {
    const { alice, made, bus, received } = setup({ direct: 'opens', relay: 'opens' });
    const heard: string[] = [];
    // A second window for Bob: the server sends it everything the first gets.
    let deliver: (message: SignalingEnvelope) => void = () => undefined;
    const pcs = vi.fn();
    const second = new DirectTransferController({
      userId: 'bob',
      signaling: { send: () => undefined, onMessage: (handler) => ((deliver = handler), () => undefined) },
      fetchIceServers: async () => [STUN],
      peerConnectionFactory: pcs,
    });
    second.on('answered', () => heard.push('answered'));
    await send(alice);
    const request = bus.history[0].message;
    deliver(request.event === 'transfer:request' ? request : (null as never));
    deliver({ event: 'rtc:signal', data: { transfer_id: 't', payload: { type: 'offer', sdp: 'x' } } });
    deliver({ event: 'transfer:response', data: { transfer_id: 't', accepted: true } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(pcs).not.toHaveBeenCalled();
    expect(heard).toEqual(['answered']);
    expect(second.getTransfer('t')).toBeUndefined();
    await vi.waitFor(() => expect(received()).toEqual(FILE));
    expect(made).toHaveLength(2);
  });
});

describe('routeFromStats', () => {
  const pair = { type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R' };
  const ends = (local: string, remote: string): [string, unknown][] => [
    ['L', { type: 'local-candidate', candidateType: local }],
    ['R', { type: 'remote-candidate', candidateType: remote }],
  ];
  it('reads the pair in use, however the browser marks it', () => {
    const unused: [string, unknown] = ['X', { ...pair, localCandidateId: 'none', state: 'waiting' }];
    expect(routeFromStats(new Map([unused, ['P', { ...pair, nominated: true, state: 'succeeded' }], ...ends('host', 'relay')]))).toBe('relay');
    expect(routeFromStats(new Map([unused, ['P', { ...pair, selected: true }], ...ends('prflx', 'host')]))).toBe('direct');
  });
  it('admits when it cannot tell', () => {
    expect(routeFromStats(new Map([['P', { ...pair, state: 'waiting' }]]))).toBeNull();
    expect(routeFromStats(new Map([['P', { ...pair, selected: true }]]))).toBeNull();
  });
});
