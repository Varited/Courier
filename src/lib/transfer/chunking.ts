import type { BinarySource, DataChannelLike } from './types';

export const MIN_CHUNK_SIZE = 16 * 1024;
export const DEFAULT_CHUNK_SIZE = 16 * 1024;
export const MAX_CHUNK_SIZE = 64 * 1024;
export const CHUNK_HEADER_BYTES = 4;
export const DEFAULT_HIGH_WATER_MARK = 256 * 1024;
export const DEFAULT_LOW_WATER_MARK = 64 * 1024;

export function normalizeChunkSize(requested: number): number {
  if (!Number.isFinite(requested)) return DEFAULT_CHUNK_SIZE;
  return Math.max(MIN_CHUNK_SIZE, Math.min(MAX_CHUNK_SIZE, Math.floor(requested)));
}

export function calculateChunkCount(totalBytes: number, chunkSize: number): number {
  if (totalBytes <= 0) return 0;
  const size = normalizeChunkSize(chunkSize);
  return Math.ceil(totalBytes / size);
}

/**
 * Encodes a binary chunk frame: `[4-byte uint32 BE chunkIndex][payload]`.
 */
export function encodeChunkFrame(chunkIndex: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(CHUNK_HEADER_BYTES + payload.byteLength);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  view.setUint32(0, chunkIndex, false);
  frame.set(payload, CHUNK_HEADER_BYTES);
  return frame;
}

/**
 * Decodes a binary chunk frame received over `RTCDataChannel`.
 */
export function decodeChunkFrame(
  data: ArrayBuffer | ArrayBufferView,
): { chunkIndex: number; payload: Uint8Array } {
  const bytes =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

  if (bytes.byteLength < CHUNK_HEADER_BYTES) {
    throw new Error(`Invalid chunk frame: length ${bytes.byteLength} < ${CHUNK_HEADER_BYTES}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkIndex = view.getUint32(0, false);
  const payload = bytes.slice(CHUNK_HEADER_BYTES);
  return { chunkIndex, payload };
}

export interface StreamChunksOptions {
  channel: DataChannelLike;
  source: BinarySource;
  chunkSize?: number;
  highWaterMark?: number;
  lowWaterMark?: number;
  signal?: AbortSignal;
  onProgress?: (bytesSent: number, totalBytes: number) => void;
}

export interface StreamChunksResult {
  totalChunks: number;
  totalBytes: number;
  chunkSize: number;
}

/**
 * Reads `source` sequentially in bounded 16–64 KiB slices and writes binary
 * frames over `channel`, pausing whenever `bufferedAmount >= highWaterMark`
 * until `bufferedamountlow` fires (or aborting immediately on `signal`).
 */
export async function streamChunksWithBackpressure(
  options: StreamChunksOptions,
): Promise<StreamChunksResult> {
  const chunkSize = normalizeChunkSize(options.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const highWaterMark = Math.max(chunkSize, options.highWaterMark ?? DEFAULT_HIGH_WATER_MARK);
  const lowWaterMark = Math.max(
    0,
    Math.min(highWaterMark, options.lowWaterMark ?? DEFAULT_LOW_WATER_MARK),
  );
  const totalBytes = options.source.size;
  const totalChunks = calculateChunkCount(totalBytes, chunkSize);

  options.channel.bufferedAmountLowThreshold = lowWaterMark;

  if (totalBytes === 0) {
    options.onProgress?.(0, 0);
    return { totalChunks: 0, totalBytes: 0, chunkSize };
  }

  let offset = 0;
  let chunkIndex = 0;

  while (offset < totalBytes) {
    throwIfAborted(options.signal);
    if (options.channel.readyState !== 'open') {
      throw new Error(`DataChannel closed while streaming (state=${options.channel.readyState})`);
    }

    if (options.channel.bufferedAmount >= highWaterMark) {
      await waitForBufferDrain(options.channel, options.signal);
      throwIfAborted(options.signal);
      if (options.channel.readyState !== 'open') {
        throw new Error(`DataChannel closed while draining buffer`);
      }
    }

    const end = Math.min(totalBytes, offset + chunkSize);
    const buffer = await options.source.slice(offset, end).arrayBuffer();
    throwIfAborted(options.signal);
    if (options.channel.readyState !== 'open') {
      throw new Error(`DataChannel closed before sending chunk ${chunkIndex}`);
    }

    const payload = new Uint8Array(buffer);
    const frame = encodeChunkFrame(chunkIndex, payload);
    options.channel.send(frame);

    offset = end;
    chunkIndex += 1;
    options.onProgress?.(offset, totalBytes);
  }

  return { totalChunks, totalBytes, chunkSize };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const reason = signal.reason;
  if (reason instanceof Error) throw reason;
  throw new Error(typeof reason === 'string' ? reason : 'Transfer cancelled');
}

function waitForBufferDrain(
  channel: DataChannelLike,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const reason = signal.reason;
      reject(reason instanceof Error ? reason : new Error(String(reason ?? 'Transfer cancelled')));
      return;
    }

    const prevLow = channel.onbufferedamountlow;
    const prevClose = channel.onclose;

    const cleanup = () => {
      if (channel.onbufferedamountlow === onLow) channel.onbufferedamountlow = prevLow;
      if (channel.onclose === onClose) channel.onclose = prevClose;
      signal?.removeEventListener('abort', onAbort);
    };

    const onLow = (ev: Event) => {
      cleanup();
      prevLow?.(ev);
      resolve();
    };

    const onClose = (ev: Event) => {
      cleanup();
      prevClose?.(ev);
      reject(new Error('DataChannel closed while waiting for backpressure drain'));
    };

    const onAbort = () => {
      cleanup();
      const reason = signal?.reason;
      reject(reason instanceof Error ? reason : new Error(String(reason ?? 'Transfer cancelled')));
    };

    channel.onbufferedamountlow = onLow;
    channel.onclose = onClose;
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
