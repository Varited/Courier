import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type StartOfflineInput } from '../../lib/api';
import { DirectTransferController } from '../../lib/transfer/controller';
import { OfflineDelivery, OfflineError, type OfflineApi, type OfflineRoute, type Put } from '../../lib/transfer/offline';
import { sealedSize } from '../../lib/transfer/seal';
import type { SignalingEnvelope, TransferControllerEvents } from '../../lib/transfer/types';
import { bytesOf, createBinarySource } from './mocks';

const FILE = Uint8Array.from({ length: 5000 }, (_, i) => i % 251);
const EXPIRES = 1_800_000_000_000;

/** What the server and the bucket would remember. */
function fakeService() {
  const keys = new Map<string, Array<{ key_id: string; public_key: string }>>();
  const files = new Map<string, StartOfflineInput>();
  const bucket = new Map<string, Uint8Array>();
  const apiFor = (userId: string): OfflineApi => ({
    async putDeviceKey(public_key) {
      const raw = Uint8Array.from(atob(public_key), (char) => char.charCodeAt(0));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      const key_id = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      keys.set(userId, [{ key_id, public_key }]);
      return { key_id };
    },
    deviceKeysOf: async (id) => ({ keys: keys.get(id) ?? [] }),
    startOffline: async (input) => {
      files.set(input.transfer_id, input);
      return { upload_url: `https://bucket.test/${input.transfer_id}`, expires_at_ms: EXPIRES };
    },
    completeOffline: async () => ({ expires_at_ms: EXPIRES }),
    collectOffline: async (id) => ({ ...files.get(id)!, download_url: `https://bucket.test/${id}` }),
  });
  const put: Put = async (url, body, { onProgress }) => {
    const bytes = await bytesOf(body);
    onProgress(bytes.length / 2);
    bucket.set(url, bytes);
    onProgress(bytes.length);
  };
  vi.stubGlobal('fetch', async (url: string) => new Response(bucket.get(url) as BodyInit | undefined, { status: bucket.has(url) ? 200 : 404 }));
  return { keys, files, bucket, apiFor, put };
}

const LETTER = { transferId: 't', senderId: 'alice', recipientId: 'bob', fileName: 'a.bin', fileSize: FILE.length };
const hooks = (onProgress: (bytes: number) => void = () => undefined, signal = new AbortController().signal) => ({ signal, onProgress });

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('OfflineDelivery', () => {
  const pair = () => {
    const service = fakeService();
    const person = (userId: string, api: Partial<OfflineApi> = {}) =>
      new OfflineDelivery({ userId, api: { ...service.apiFor(userId), ...api }, put: service.put, retryAfterMs: 1 });
    return { ...service, person };
  };

  it('carries a file that only the recipient can read', async () => {
    const { person, bucket, files } = pair();
    await person('bob').register();
    const sent: number[] = [];
    const result = await person('alice').send(LETTER, createBinarySource('a.bin', FILE), hooks((n) => sent.push(n)));
    expect(result.expiresAtMs).toBe(EXPIRES);
    expect(sent.at(-1)).toBe(FILE.length);

    const [stored] = bucket.values();
    expect(stored.length).toBe(sealedSize(FILE.length));
    expect(files.get('t')?.sealed_size).toBe(stored.length);
    // A run of the plain file must not appear in what is stored.
    expect([...stored].join()).not.toContain([...FILE.subarray(100, 108)].join());

    expect(await person('bob').receive(LETTER, hooks())).toEqual(FILE);
  });

  it('says what is wrong in words, and whether trying again helps', async () => {
    const { person, bucket } = pair();
    const file = createBinarySource('a.bin', FILE);
    await expect(person('alice').send(LETTER, file, hooks())).rejects.toMatchObject({
      trouble: 'refused',
      message: expect.stringContaining('have not opened'),
    });
    await person('bob').register();
    const fails = (status: number, message: string) => async () => {
      throw new ApiError(status, message);
    };
    const start = (status: number) => person('alice', { startOffline: fails(status, 'Too big.') }).send(LETTER, file, hooks());
    await expect(start(503)).rejects.toMatchObject({ trouble: 'off' });
    await expect(start(413)).rejects.toMatchObject({ trouble: 'refused', message: 'Too big.' });
    await expect(start(0)).rejects.toMatchObject({ trouble: 'connection' });

    await person('alice').send(LETTER, file, hooks());
    const [url, stored] = [...bucket][0];
    bucket.set(url, stored.map((byte, i) => (i === 9 ? byte ^ 1 : byte)));
    await expect(person('bob').receive(LETTER, hooks())).rejects.toMatchObject({ trouble: 'damaged' });
    bucket.set(url, stored.slice(0, 100));
    await expect(person('bob').receive(LETTER, hooks())).rejects.toMatchObject({ trouble: 'connection' });
    bucket.clear();
    await expect(person('bob').receive(LETTER, hooks())).rejects.toMatchObject({ trouble: 'connection' });

    // A new computer has a new key, and cannot open what came before.
    localStorage.clear();
    await expect(person('bob').receive(LETTER, hooks())).rejects.toMatchObject({ message: expect.stringContaining('another of your devices') });
  });

  it('does not waste an upload on one lost message', async () => {
    const { person } = pair();
    await person('bob').register();
    const completeOffline = vi
      .fn<OfflineApi['completeOffline']>()
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockResolvedValue({ expires_at_ms: EXPIRES });
    await person('alice', { completeOffline }).send(LETTER, createBinarySource('a.bin', FILE), hooks());
    expect(completeOffline).toHaveBeenCalledTimes(2);
  });
});

describe('the controller, when they are offline', () => {
  function setup(userId: string, offline?: Partial<OfflineRoute>) {
    const sent: SignalingEnvelope[] = [];
    let hear: (message: SignalingEnvelope) => void = () => undefined;
    const events: Array<[keyof TransferControllerEvents, unknown]> = [];
    const pcs = vi.fn();
    const controller = new DirectTransferController({
      userId,
      signaling: { send: (m) => void sent.push(m), onMessage: (handler) => ((hear = handler), () => undefined) },
      fetchIceServers: async () => [],
      peerConnectionFactory: pcs,
      offline: offline && {
        send: offline.send ?? (async () => ({ expiresAtMs: EXPIRES })),
        receive: offline.receive ?? (async () => FILE),
      },
    });
    for (const name of ['incoming', 'stored', 'declined', 'error', 'complete', 'route', 'answered'] as const) {
      controller.on(name, (event: unknown) => events.push([name, event]));
    }
    const names = () => events.map(([name]) => name);
    const said = () => sent.flatMap((m) => (m.event === 'transfer:status' ? [m.data.state] : []));
    return { controller, sent, said, events, names, pcs, hear: (m: SignalingEnvelope) => hear(m) };
  }
  type Side = ReturnType<typeof setup>;

  const start = async (side: Side) => {
    await side.controller.initiateTransfer({ toUserId: 'bob', transferId: 't', file: createBinarySource('a.bin', FILE) });
    side.hear({ event: 'transfer:response', data: { transfer_id: 't', accepted: false, reason: 'offline' } });
    await vi.waitFor(() => expect(side.events.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const offer = (side: Side) =>
    side.hear({
      event: 'transfer:request',
      data: { transfer_id: 't', from_user: 'alice', file_name: 'a.bin', file_size: FILE.length, route: 'offline' },
    });
  const status = (state: 'transferring' | 'completed' | 'expired' | 'cancelled'): SignalingEnvelope => ({
    event: 'transfer:status',
    data: { transfer_id: 't', state, bytes_transferred: 0 },
  });

  it('leaves the file in storage, and follows it until it arrives', async () => {
    const send = vi.fn<OfflineRoute['send']>(async (_letter, _file, { onProgress }) => {
      onProgress(2500);
      return { expiresAtMs: EXPIRES };
    });
    const alice = setup('alice', { send });
    await start(alice);
    expect(send.mock.calls[0][0]).toEqual(LETTER);
    expect(alice.names()).toEqual(['route', 'stored']);
    expect(alice.controller.getTransfer('t')).toMatchObject({ state: 'pending', route: 'offline' });

    alice.hear({ event: 'transfer:response', data: { transfer_id: 't', accepted: true } });
    alice.hear(status('transferring'));
    expect(alice.controller.getTransfer('t')?.state).toBe('transferring');
    alice.hear(status('completed'));
    expect(alice.controller.getTransfer('t')?.state).toBe('completed');
    expect(alice.pcs).not.toHaveBeenCalled();
  });

  it('says they are offline when nothing can hold the file', async () => {
    const without = setup('alice');
    await start(without);
    expect(without.events.at(-1)).toEqual(['declined', { transferId: 't', byUserId: 'bob', reason: 'offline' }]);
    const off = setup('alice', { send: () => Promise.reject(new OfflineError('off', 'x')) });
    await start(off);
    expect(off.events.at(-1)).toEqual(['declined', { transferId: 't', byUserId: 'bob', reason: 'offline' }]);
    expect(off.said()).toEqual([]);
  });

  it('fails out loud when the upload does not work', async () => {
    const alice = setup('alice', { send: () => Promise.reject(new OfflineError('refused', 'Too big.')) });
    await start(alice);
    expect(alice.events.at(-1)).toMatchObject(['error', { message: 'Too big.' }]);
    expect(alice.controller.getTransfer('t')?.state).toBe('failed');
    expect(alice.said()).toEqual(['failed']);
  });

  it('can be cancelled during the upload, and taken back after it', async () => {
    let aborted = false;
    const alice = setup('alice', {
      send: (_l, _f, { signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(signal.reason);
          }),
        ),
    });
    await start(alice);
    await alice.controller.cancelTransfer('t');
    expect(aborted).toBe(true);
    expect(alice.said()).toEqual(['cancelled']);

    const later = setup('alice', {});
    await start(later);
    await later.controller.cancelTransfer('t');
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(later.said()).toEqual(['cancelled']);
    expect(later.names()).not.toContain('error');
  });

  it('expires on both sides', async () => {
    const alice = setup('alice', {});
    await start(alice);
    alice.hear(status('expired'));
    expect(alice.controller.getTransfer('t')?.state).toBe('expired');
  });

  it('is only "completed" once the recipient has saved it', async () => {
    const bob = setup('bob', {});
    offer(bob);
    offer(bob);
    expect(bob.names()).toEqual(['incoming']);
    let saved: () => void = () => undefined;
    bob.controller.on('complete', ({ waitUntil }) => waitUntil?.(new Promise<void>((resolve) => (saved = resolve))));
    await bob.controller.acceptTransfer('t');
    await vi.waitFor(() => expect(bob.names()).toContain('complete'));
    expect(bob.said()).toEqual(['transferring']);
    saved();
    await vi.waitFor(() => expect(bob.said()).toEqual(['transferring', 'completed']));
    expect(bob.pcs).not.toHaveBeenCalled();
    expect(bob.controller.getTransfer('t')).toMatchObject({ state: 'completed', bytesTransferred: FILE.length });
  });

  it('keeps the stored copy when the download or the saving breaks off, and tries again', async () => {
    const receive = vi
      .fn<OfflineRoute['receive']>()
      .mockRejectedValueOnce(new OfflineError('connection', 'The download broke off.'))
      .mockResolvedValue(FILE);
    const bob = setup('bob', { receive });
    let full = true;
    bob.controller.on('complete', ({ waitUntil }) => waitUntil?.(full ? Promise.reject(new Error('Disk full.')) : Promise.resolve()));
    offer(bob);
    await bob.controller.acceptTransfer('t');
    await vi.waitFor(() => expect(bob.events.at(-1)).toMatchObject(['error', { recoverable: true }]));
    // Straight away, without waiting for a reconnection.
    await bob.controller.acceptTransfer('t');
    await vi.waitFor(() => expect(bob.events.at(-1)).toMatchObject(['error', { message: 'Disk full.', recoverable: true }]));
    // Or after one.
    offer(bob);
    expect(bob.names().at(-1)).toBe('incoming');
    full = false;
    await bob.controller.acceptTransfer('t');
    await vi.waitFor(() => expect(bob.said().at(-1)).toBe('completed'));
    expect(bob.said()).not.toContain('failed');
  });

  it('gives up for good on a file that will never open', async () => {
    const bob = setup('bob', { receive: () => Promise.reject(new OfflineError('damaged', 'Damaged.')) });
    offer(bob);
    await bob.controller.acceptTransfer('t');
    await vi.waitFor(() => expect(bob.said()).toEqual(['transferring', 'failed']));
    expect(bob.events.at(-1)).toMatchObject(['error', { recoverable: false }]);
  });
});
