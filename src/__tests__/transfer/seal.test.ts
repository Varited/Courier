import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadDeviceKey,
  newFileKey,
  openFile,
  openKey,
  PIECE_BYTES,
  sealedSize,
  sealFile,
  sealKey,
  type Letter,
} from '../../lib/transfer/seal';
import { bytesOf, createBinarySource } from './mocks';

const LETTER: Letter = {
  transferId: 't_1',
  senderId: 'usr_alice',
  recipientId: 'usr_bob',
  fileName: 'año "nuevo".zip',
  fileSize: 12,
};
const never = new AbortController().signal;

const seal = (bytes: Uint8Array, key: Uint8Array<ArrayBuffer>) => sealFile(createBinarySource('f', bytes), key, never);

/** Arrives the way networks deliver it: cut anywhere. */
function arriving(bytes: Uint8Array, step = 300_007): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + step));
      at += step;
    },
  });
}

const sample = (size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 31) % 256);

beforeEach(() => localStorage.clear());

describe('sealed files', () => {
  it.each([0, 1, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES + 1, 2 * PIECE_BYTES])('comes back whole at %i bytes', async (size) => {
    const file = sample(size);
    const key = newFileKey();
    const sealed = await bytesOf(await seal(file, key));
    expect(sealed.length).toBe(sealedSize(size));
    let progress = -1;
    const opened = await openFile(arriving(sealed), key, size, (bytes) => (progress = bytes));
    // `toEqual` takes seconds on megabytes.
    expect(opened.length === size && opened.every((byte, i) => byte === file[i])).toBe(true);
    expect(progress).toBe(size);
  });

  it('will not open once anything was changed, moved or cut off', async () => {
    const size = 2 * PIECE_BYTES + 100;
    const key = newFileKey();
    const sealed = await bytesOf(await seal(sample(size), key));
    const piece = PIECE_BYTES + 16;
    const open = (bytes: Uint8Array, fileSize = size, with_ = key) => openFile(arriving(bytes), with_, fileSize, () => undefined);

    const flipped = sealed.slice();
    flipped[piece + 5] ^= 1;
    await expect(open(flipped)).rejects.toThrow();
    const swapped = new Uint8Array(sealed);
    swapped.set(sealed.subarray(piece, 2 * piece), 0);
    swapped.set(sealed.subarray(0, piece), piece);
    await expect(open(swapped)).rejects.toThrow();
    await expect(open(sealed.subarray(0, 2 * piece))).rejects.toThrow('ended early');
    // Dropping the end and lying about the size does not help either.
    await expect(open(sealed.subarray(0, 2 * piece), 2 * PIECE_BYTES)).rejects.toThrow();
    await expect(open(sealed, size, newFileKey())).rejects.toThrow();
  });
});

describe('keys', () => {
  it('stay the same for an account, and differ between accounts', async () => {
    const first = await loadDeviceKey('usr_bob');
    const again = await loadDeviceKey('usr_bob');
    expect(again.public_key).toBe(first.public_key);
    expect(atob(first.public_key)).toHaveLength(65);
    expect(first.key_id).toMatch(/^[0-9a-f]{64}$/);
    expect(first.privateKey.extractable).toBe(false);
    expect((await loadDeviceKey('usr_carol')).key_id).not.toBe(first.key_id);
  });

  it('open only for the right device, and only for the file they were sealed with', async () => {
    const bob = await loadDeviceKey('usr_bob');
    const eve = await loadDeviceKey('usr_eve');
    const key = newFileKey();
    const sealed = await sealKey(key, bob, LETTER);
    expect(sealed.key_id).toBe(bob.key_id);
    expect(atob(sealed.wrapped_key)).toHaveLength(48);
    expect(await openKey(sealed, bob, LETTER)).toEqual(key);
    await expect(openKey(sealed, eve, LETTER)).rejects.toThrow();
    for (const change of [{ fileName: 'virus.exe' }, { senderId: 'usr_eve' }, { transferId: 't_2' }, { fileSize: 13 }]) {
      await expect(openKey(sealed, bob, { ...LETTER, ...change })).rejects.toThrow();
    }
  });
});
