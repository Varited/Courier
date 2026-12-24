/*
 * Sealing files for people who are offline. The formats are in "Offline
 * Delivery" in docs/contracts.md. Nothing in this file talks to the network.
 */
import type { BinarySource } from './types';

export const PIECE_BYTES = 1024 * 1024;
const TAG_BYTES = 16;
const INFO = new TextEncoder().encode('courier-offline-v1');
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

/** A file's key, encrypted so that only one device can open it. */
export interface SealedKey {
  key_id: string;
  ephemeral_key: string;
  wrapped_key: string;
}

export interface PublicDeviceKey {
  key_id: string;
  public_key: string;
}

export interface DeviceKey extends PublicDeviceKey {
  privateKey: CryptoKey;
}

/** What a sealed key belongs to. Change any of it and the key will not open. */
export interface Letter {
  transferId: string;
  senderId: string;
  recipientId: string;
  fileName: string;
  fileSize: number;
}

const subtle = () => globalThis.crypto.subtle;

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

const fromBase64Url = (text: string) => fromBase64(text.replace(/-/g, '+').replace(/_/g, '/'));

function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}

const labelOf = (letter: Letter) =>
  new TextEncoder().encode(
    JSON.stringify([letter.transferId, letter.senderId, letter.recipientId, letter.fileName, letter.fileSize]),
  );

/* ---------- This device's own key ---------- */

async function openDeviceKey(stored: string): Promise<DeviceKey> {
  const jwk = JSON.parse(stored) as JsonWebKey;
  const point = join(new Uint8Array([4]), fromBase64Url(jwk.x!), fromBase64Url(jwk.y!));
  const id = new Uint8Array(await subtle().digest('SHA-256', point));
  return {
    key_id: Array.from(id, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    public_key: toBase64(point),
    privateKey: await subtle().importKey('jwk', jwk, CURVE, false, ['deriveBits']),
  };
}

/**
 * This device's key for this account, made on first use. It sits next to the
 * session token, and stays when someone signs out, or files that wait for them
 * could never be opened.
 */
export async function loadDeviceKey(userId: string): Promise<DeviceKey> {
  const name = `courier.device-key.${userId}`;
  const load = async () => {
    const stored = localStorage.getItem(name);
    if (stored) return openDeviceKey(stored);
    const pair = await subtle().generateKey(CURVE, true, ['deriveBits']);
    const { kty, crv, x, y, d } = await subtle().exportKey('jwk', pair.privateKey);
    const made = JSON.stringify({ kty, crv, x, y, d });
    localStorage.setItem(name, made);
    return openDeviceKey(made);
  };
  // The pill and the main window start together, and must not make one each.
  return navigator.locks ? navigator.locks.request(name, load) : load();
}

/* ---------- Keys for files ---------- */

async function wrappingKey(
  own: CryptoKey,
  other: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  use: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const theirs = await subtle().importKey('raw', other, CURVE, false, []);
  const secret = await subtle().deriveBits({ name: 'ECDH', public: theirs }, own, 256);
  const master = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: INFO },
    master,
    { name: 'AES-GCM', length: 256 },
    false,
    [use],
  );
}

export async function sealKey(fileKey: Uint8Array<ArrayBuffer>, device: PublicDeviceKey, letter: Letter): Promise<SealedKey> {
  const pair = await subtle().generateKey(CURVE, true, ['deriveBits']);
  const ephemeral = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const theirs = fromBase64(device.public_key);
  const key = await wrappingKey(pair.privateKey, theirs, join(ephemeral, theirs), 'encrypt');
  // Every ephemeral key is used once, so its one message can have a fixed nonce.
  const wrapped = await subtle().encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: labelOf(letter) },
    key,
    fileKey,
  );
  return {
    key_id: device.key_id,
    ephemeral_key: toBase64(ephemeral),
    wrapped_key: toBase64(new Uint8Array(wrapped)),
  };
}

export async function openKey(sealed: SealedKey, device: DeviceKey, letter: Letter): Promise<Uint8Array<ArrayBuffer>> {
  const ephemeral = fromBase64(sealed.ephemeral_key);
  const salt = join(ephemeral, fromBase64(device.public_key));
  const key = await wrappingKey(device.privateKey, ephemeral, salt, 'decrypt');
  const fileKey = await subtle().decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: labelOf(letter) },
    key,
    fromBase64(sealed.wrapped_key),
  );
  return new Uint8Array(fileKey);
}

/* ---------- Files ---------- */

export const newFileKey = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

const piecesOf = (fileSize: number) => Math.max(1, Math.ceil(fileSize / PIECE_BYTES));

export const sealedSize = (fileSize: number) => fileSize + TAG_BYTES * piecesOf(fileSize);

/** Its place, and whether it is the last, so none can be moved or left off. */
function nonce(piece: number, last: boolean): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setUint32(7, piece);
  bytes[11] = last ? 1 : 0;
  return bytes;
}

const importFileKey = (raw: Uint8Array<ArrayBuffer>, use: 'encrypt' | 'decrypt') =>
  subtle().importKey('raw', raw, 'AES-GCM', false, [use]);

export async function sealFile(file: BinarySource, rawKey: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<Blob> {
  const key = await importFileKey(rawKey, 'encrypt');
  const pieces = piecesOf(file.size);
  const sealed: Blob[] = [];
  for (let i = 0; i < pieces; i += 1) {
    signal.throwIfAborted();
    const start = i * PIECE_BYTES;
    const end = Math.min(file.size, start + PIECE_BYTES);
    const plain = await file.slice(start, end).arrayBuffer();
    // A file that shrank since it was chosen would be stored cut short.
    if (plain.byteLength !== end - start) throw new Error('The file changed while it was being read.');
    const iv = nonce(i, i === pieces - 1);
    // As blobs, big files can be moved out of memory by the browser.
    sealed.push(new Blob([await subtle().encrypt({ name: 'AES-GCM', iv }, key, plain)]));
  }
  return new Blob(sealed);
}

/** Opens a sealed file as it arrives. Rejects if a single bit was changed. */
export async function openFile(
  body: ReadableStream<Uint8Array>,
  rawKey: Uint8Array<ArrayBuffer>,
  fileSize: number,
  onProgress: (bytes: number) => void,
): Promise<Uint8Array> {
  const key = await importFileKey(rawKey, 'decrypt');
  const pieces = piecesOf(fileSize);
  const file = new Uint8Array(fileSize);
  const reader = body.getReader();
  let waiting: Uint8Array[] = [];
  let held = 0;
  let piece = 0;
  let written = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) {
      waiting.push(value);
      held += value.byteLength;
    }
    for (;;) {
      if (piece === pieces) break;
      const last = piece === pieces - 1;
      const size = (last ? fileSize - piece * PIECE_BYTES : PIECE_BYTES) + TAG_BYTES;
      if (held < size) break;
      const all = join(...waiting);
      const plain = await subtle().decrypt({ name: 'AES-GCM', iv: nonce(piece, last) }, key, all.subarray(0, size));
      file.set(new Uint8Array(plain), written);
      written += plain.byteLength;
      piece += 1;
      waiting = [all.subarray(size)];
      held -= size;
      onProgress(written);
    }
    if (done) break;
  }
  if (piece !== pieces) throw new Error('The download ended early.');
  return file;
}
