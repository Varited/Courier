import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DirectTransferController } from '../../lib/transfer/controller';
import { computeSha256Hex } from '../../lib/transfer/reassembly';
import type { TransferProgress } from '../../lib/transfer/types';
import {
  createBinarySource,
  FakeClock,
  FakePeerConnection,
  FakeSignalingBus,
} from './mocks';

function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (condition()) {
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Timed out waiting for condition'));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

describe('DirectTransferController (E2E sender <-> receiver lifecycle)', () => {
  beforeEach(() => {
    FakePeerConnection.reset();
  });

  function setupPair(opts?: { autoConnect?: boolean }) {
    const bus = new FakeSignalingBus();
    const clock = new FakeClock(1_000_000);
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:a.relay.metered.ca:80', username: 'u', credential: 'p' },
    ];
    const pcs: FakePeerConnection[] = [];
    const rolePcs: { sender?: FakePeerConnection; receiver?: FakePeerConnection } = {};

    const linkIfReady = () => {
      if (rolePcs.sender && rolePcs.receiver) {
        rolePcs.sender.peer = rolePcs.receiver;
        rolePcs.receiver.peer = rolePcs.sender;
      }
    };

    const makePcFactory = (role: 'sender' | 'receiver') => (config: RTCConfiguration) => {
      const pc = new FakePeerConnection(config);
      pc.autoConnect = opts?.autoConnect ?? true;
      pcs.push(pc);
      rolePcs[role] = pc;
      linkIfReady();
      return pc;
    };

    const fetchIce = vi.fn().mockResolvedValue(iceServers);

    const sender = new DirectTransferController({
      userId: 'alice',
      signaling: bus.createTransport('alice'),
      fetchIceServers: fetchIce,
      peerConnectionFactory: makePcFactory('sender'),
      now: clock.now,
    });

    const receiver = new DirectTransferController({
      userId: 'bob',
      signaling: bus.createTransport('bob'),
      fetchIceServers: fetchIce,
      peerConnectionFactory: makePcFactory('receiver'),
      now: clock.now,
    });

    return { bus, clock, pcs, rolePcs, sender, receiver, fetchIce };
  }

  it('does NOT open RTCPeerConnection before accept, then completes chunked transfer with progress & SHA-256 verification', async () => {
    const { sender, receiver, pcs, fetchIce } = setupPair();
    const fileBytes = new Uint8Array(40 * 1024 + 513);
    for (let i = 0; i < fileBytes.byteLength; i += 1) fileBytes[i] = (i * 31) % 256;
    const expectedHash = await computeSha256Hex(fileBytes);

    const incomingEvents: Array<{ transferId: string; fromUser: string; fileName: string; fileSize: number }> = [];
    const senderProgress: TransferProgress[] = [];
    const receiverProgress: TransferProgress[] = [];
    let senderDone = false;
    let receivedData: Uint8Array | undefined;
    let receivedHash: string | undefined;

    receiver.on('incoming', (ev) => incomingEvents.push(ev));
    sender.on('progress', (p) => senderProgress.push(p));
    receiver.on('progress', (p) => receiverProgress.push(p));
    sender.on('complete', () => {
      senderDone = true;
    });
    receiver.on('complete', (ev) => {
      receivedData = ev.data;
      receivedHash = ev.checksumSha256;
    });

    const snapshot = await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-e2e-1',
      file: createBinarySource('archive.bin', fileBytes, 'application/octet-stream'),
      checksumSha256: expectedHash,
    });

    expect(snapshot.state).toBe('pending');
    expect(pcs).toHaveLength(0);
    expect(fetchIce).not.toHaveBeenCalled();

    await waitFor(() => incomingEvents.length === 1);
    expect(incomingEvents[0]).toMatchObject({
      transferId: 'tr-e2e-1',
      fromUser: 'alice',
      fileName: 'archive.bin',
      fileSize: fileBytes.byteLength,
    });
    expect(pcs).toHaveLength(0);

    await receiver.acceptTransfer('tr-e2e-1');

    await waitFor(() => senderDone && receivedData !== undefined);
    expect(sender.getTransfer('tr-e2e-1')?.state).toBe('completed');
    expect(receiver.getTransfer('tr-e2e-1')?.state).toBe('completed');
    expect(receivedData).toEqual(fileBytes);
    expect(receivedHash).toBe(expectedHash);
    expect(senderProgress.at(-1)?.percentage).toBe(100);
    expect(receiverProgress.at(-1)?.percentage).toBe(100);
    expect(fetchIce).toHaveBeenCalledTimes(2);
    expect(pcs[0].config.iceServers).toHaveLength(2);
  });

  it('cleanly declines before creating any peer connection and notifies sender', async () => {
    const { sender, receiver, pcs } = setupPair();
    const declinedOnSender: Array<{ transferId: string; reason?: string }> = [];
    sender.on('declined', (ev) => declinedOnSender.push(ev));

    let gotIncoming = false;
    receiver.on('incoming', () => {
      gotIncoming = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-decline-1',
      file: createBinarySource('secret.pdf', new Uint8Array([1, 2, 3])),
    });
    await waitFor(() => gotIncoming);

    await receiver.declineTransfer('tr-decline-1', 'declined');
    await waitFor(() => declinedOnSender.length === 1);

    expect(declinedOnSender[0]).toMatchObject({ transferId: 'tr-decline-1', reason: 'declined' });
    expect(sender.getTransfer('tr-decline-1')?.state).toBe('declined');
    expect(receiver.getTransfer('tr-decline-1')?.state).toBe('declined');
    expect(pcs).toHaveLength(0);
  });

  it('handles offline fallback decline reason cleanly', async () => {
    const { sender, receiver, pcs } = setupPair();
    const declinedOnSender: Array<{ transferId: string; reason?: string }> = [];
    sender.on('declined', (ev) => declinedOnSender.push(ev));

    let gotIncoming = false;
    receiver.on('incoming', () => {
      gotIncoming = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-offline-1',
      file: createBinarySource('note.txt', new Uint8Array([65, 66])),
    });
    await waitFor(() => gotIncoming);

    await receiver.declineTransfer('tr-offline-1', 'offline');
    await waitFor(() => declinedOnSender.length === 1);

    expect(declinedOnSender[0].reason).toBe('offline');
    expect(sender.getTransfer('tr-offline-1')?.state).toBe('declined');
    expect(pcs).toHaveLength(0);
  });

  it('cancels while pending and notifies remote peer without creating WebRTC session', async () => {
    const { sender, receiver, pcs } = setupPair();
    let gotIncoming = false;
    let receiverCancelled = false;

    receiver.on('incoming', () => {
      gotIncoming = true;
    });
    receiver.on('cancelled', (ev) => {
      if (ev.transferId === 'tr-cancel-pending') receiverCancelled = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-cancel-pending',
      file: createBinarySource('a.bin', new Uint8Array(100)),
    });
    await waitFor(() => gotIncoming);

    await sender.cancelTransfer('tr-cancel-pending', 'changed mind');
    await waitFor(() => receiverCancelled);

    expect(sender.getTransfer('tr-cancel-pending')?.state).toBe('cancelled');
    expect(receiver.getTransfer('tr-cancel-pending')?.state).toBe('cancelled');
    expect(pcs).toHaveLength(0);
  });

  it('cancels while connecting (negotiating) and closes RTCPeerConnection', async () => {
    const { sender, receiver, pcs } = setupPair({ autoConnect: false });
    let gotIncoming = false;
    let senderCancelled = false;

    receiver.on('incoming', () => {
      gotIncoming = true;
    });
    sender.on('cancelled', (ev) => {
      if (ev.transferId === 'tr-cancel-connecting') senderCancelled = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-cancel-connecting',
      file: createBinarySource('b.bin', new Uint8Array(2048)),
    });
    await waitFor(() => gotIncoming);

    await receiver.acceptTransfer('tr-cancel-connecting');
    await waitFor(() => pcs.length === 2);

    await receiver.cancelTransfer('tr-cancel-connecting', 'no connection');
    await waitFor(() => senderCancelled);

    expect(sender.getTransfer('tr-cancel-connecting')?.state).toBe('cancelled');
    expect(receiver.getTransfer('tr-cancel-connecting')?.state).toBe('cancelled');
    expect(pcs[0].closed).toBe(true);
    expect(pcs[1].closed).toBe(true);
  });

  it('cancels mid-transfer, aborts streaming, closes channel/PC, and clears partial buffers', async () => {
    const { sender, receiver, pcs, rolePcs } = setupPair();
    const bigData = new Uint8Array(128 * 1024);
    for (let i = 0; i < bigData.byteLength; i += 1) bigData[i] = i % 256;

    let gotIncoming = false;
    let senderCancelled = false;
    let receiverCompleted = false;

    receiver.on('incoming', () => {
      gotIncoming = true;
    });
    sender.on('cancelled', (ev) => {
      if (ev.transferId === 'tr-cancel-mid') senderCancelled = true;
    });
    receiver.on('complete', () => {
      receiverCompleted = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-cancel-mid',
      file: createBinarySource('large.bin', bigData),
    });
    await waitFor(() => gotIncoming);

    // Pause channel delivery on sender after accept so we can reliably cancel mid-transfer
    await receiver.acceptTransfer('tr-cancel-mid');
    await waitFor(() => rolePcs.sender !== undefined && rolePcs.sender.createdChannels.length === 1);
    const senderDc = rolePcs.sender!.createdChannels[0];
    senderDc.simulateBackpressureBytes = 1;
    senderDc.deferFlush = true;

    await waitFor(
      () => sender.getTransfer('tr-cancel-mid')?.state === 'transferring' && senderDc.sent.length > 0,
    );

    await receiver.cancelTransfer('tr-cancel-mid', 'stop now');
    await waitFor(() => senderCancelled);

    expect(sender.getTransfer('tr-cancel-mid')?.state).toBe('cancelled');
    expect(receiver.getTransfer('tr-cancel-mid')?.state).toBe('cancelled');
    expect(receiverCompleted).toBe(false);
    expect(pcs[0].closed).toBe(true);
    expect(pcs[1].closed).toBe(true);
  });

  it('buffers ICE candidates arriving before remoteDescription is set', async () => {
    const { sender, receiver, rolePcs } = setupPair({ autoConnect: false });
    let gotIncoming = false;
    receiver.on('incoming', () => {
      gotIncoming = true;
    });

    await sender.initiateTransfer({
      toUserId: 'bob',
      transferId: 'tr-ice-buf',
      file: createBinarySource('ice.bin', new Uint8Array([1, 2, 3])),
    });
    await waitFor(() => gotIncoming);

    // Push ICE candidate before accept/PC creation
    sender.handleRemoteMessage({
      event: 'rtc:signal',
      data: {
        transfer_id: 'tr-ice-buf',
        from_user: 'bob',
        payload: {
          type: 'ice-candidate',
          candidate: { candidate: 'candidate:early', sdpMid: '0', sdpMLineIndex: 0 },
        },
      },
    });

    await receiver.acceptTransfer('tr-ice-buf');
    await waitFor(() => rolePcs.sender !== undefined && rolePcs.sender.remoteDescription !== null);
    await waitFor(() =>
      Boolean(rolePcs.sender?.addedCandidates.some((c) => c.candidate === 'candidate:early')),
    );

    expect(rolePcs.sender?.addedCandidates.some((c) => c.candidate === 'candidate:early')).toBe(
      true,
    );
  });
});
