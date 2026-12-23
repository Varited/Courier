import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CHUNK_SIZE,
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  decodeChunkFrame,
  encodeChunkFrame,
  normalizeChunkSize,
  streamChunksWithBackpressure,
} from '../../lib/transfer/chunking';
import { createBinarySource, FakeDataChannel } from './mocks';

describe('chunking, framing, and backpressure', () => {
  it('bounds chunk sizes between 16 KiB and 64 KiB', () => {
    expect(MIN_CHUNK_SIZE).toBe(16 * 1024);
    expect(MAX_CHUNK_SIZE).toBe(64 * 1024);
    expect(DEFAULT_CHUNK_SIZE).toBe(16 * 1024);
    expect(normalizeChunkSize(1024)).toBe(MIN_CHUNK_SIZE);
    expect(normalizeChunkSize(1024 * 1024)).toBe(MAX_CHUNK_SIZE);
    expect(normalizeChunkSize(32 * 1024)).toBe(32 * 1024);
  });

  it('encodes and decodes binary chunk frames with uint32 BE chunkIndex', () => {
    const payload = new Uint8Array([10, 20, 30, 40, 255]);
    const frame = encodeChunkFrame(42, payload);
    expect(frame.byteLength).toBe(4 + payload.byteLength);

    const decoded = decodeChunkFrame(frame);
    expect(decoded.chunkIndex).toBe(42);
    expect(Array.from(decoded.payload)).toEqual([10, 20, 30, 40, 255]);
  });

  it('rejects truncated frames shorter than 4-byte header', () => {
    expect(() => decodeChunkFrame(new ArrayBuffer(3))).toThrow(/frame/i);
  });

  it('streams chunks with exact boundaries and pauses on high bufferedAmount until bufferedamountlow', async () => {
    const totalBytes = 64 * 1024 + 123;
    const data = new Uint8Array(totalBytes);
    for (let i = 0; i < totalBytes; i += 1) data[i] = i % 251;

    const channel = new FakeDataChannel('courier-transfer');
    channel.simulateBackpressureBytes = 1;
    channel.open();

    const progressMarks: number[] = [];
    const controller = new AbortController();

    const streamPromise = streamChunksWithBackpressure({
      channel,
      source: createBinarySource('big.bin', data),
      chunkSize: MIN_CHUNK_SIZE,
      highWaterMark: MIN_CHUNK_SIZE * 2,
      lowWaterMark: MIN_CHUNK_SIZE,
      signal: controller.signal,
      onProgress: (sentBytes) => progressMarks.push(sentBytes),
    });

    // Wait a tick for initial chunks to fill bufferedAmount >= highWaterMark
    await new Promise((r) => setTimeout(r, 20));
    expect(channel.bufferedAmountLowThreshold).toBe(MIN_CHUNK_SIZE);
    expect(channel.sent.length).toBeGreaterThanOrEqual(2);
    expect(channel.sent.length).toBeLessThan(5);

    // Drain buffer repeatedly until stream finishes
    while (channel.sent.length < 5) {
      channel.drainBufferTo(0);
      await new Promise((r) => setTimeout(r, 10));
    }

    const result = await streamPromise;
    expect(result.totalChunks).toBe(5);
    expect(result.totalBytes).toBe(totalBytes);
    expect(progressMarks[progressMarks.length - 1]).toBe(totalBytes);

    // Verify re-read chunk bytes match original
    const reassembled = new Uint8Array(totalBytes);
    let offset = 0;
    for (let i = 0; i < channel.sent.length; i += 1) {
      const frame = channel.sent[i] as Uint8Array;
      const decoded = decodeChunkFrame(frame);
      expect(decoded.chunkIndex).toBe(i);
      reassembled.set(decoded.payload, offset);
      offset += decoded.payload.byteLength;
    }
    expect(reassembled).toEqual(data);
  });

  it('handles zero-byte files cleanly with zero chunk frames', async () => {
    const channel = new FakeDataChannel('courier-transfer');
    channel.open();

    const result = await streamChunksWithBackpressure({
      channel,
      source: createBinarySource('empty.txt', new Uint8Array(0)),
      chunkSize: MIN_CHUNK_SIZE,
      highWaterMark: MIN_CHUNK_SIZE * 2,
      lowWaterMark: MIN_CHUNK_SIZE,
    });

    expect(result.totalChunks).toBe(0);
    expect(result.totalBytes).toBe(0);
    expect(channel.sent).toHaveLength(0);
  });

  it('aborts immediately when AbortSignal fires while waiting for backpressure', async () => {
    const data = new Uint8Array(64 * 1024);
    const channel = new FakeDataChannel('courier-transfer');
    channel.simulateBackpressureBytes = 1;
    channel.open();

    const controller = new AbortController();
    const streamPromise = streamChunksWithBackpressure({
      channel,
      source: createBinarySource('cancel.bin', data),
      chunkSize: MIN_CHUNK_SIZE,
      highWaterMark: MIN_CHUNK_SIZE,
      lowWaterMark: MIN_CHUNK_SIZE / 2,
      signal: controller.signal,
    });

    await new Promise((r) => setTimeout(r, 15));
    controller.abort(new Error('transfer cancelled'));

    await expect(streamPromise).rejects.toThrow(/cancel/i);
    expect(channel.sent.length).toBeLessThan(4);
  });
});
