import { describe, it, expect } from 'vitest';
import { computeSha256Hex, ChunkAssembler } from '../../lib/transfer/reassembly';
import { ProgressEstimator } from '../../lib/transfer/progress';
import { FakeClock } from './mocks';

describe('ChunkAssembler integrity verification and buffer GC', () => {
  it('reassembles out-of-order chunks and verifies size and SHA-256', async () => {
    const full = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const checksum = await computeSha256Hex(full);

    const assembler = new ChunkAssembler({
      transferId: 'tr-1',
      name: 'data.bin',
      size: full.byteLength,
      mimeType: 'application/octet-stream',
      totalChunks: 3,
      chunkSize: 4,
      expectedChecksumSha256: checksum,
    });

    assembler.addChunk(2, full.slice(8, 10));
    assembler.addChunk(0, full.slice(0, 4));
    assembler.addChunk(1, full.slice(4, 8));

    expect(assembler.bytesReceived).toBe(10);
    expect(assembler.isComplete()).toBe(true);

    const verified = await assembler.finalize();
    expect(verified.data).toEqual(full);
    expect(verified.checksumSha256).toBe(checksum);
  });

  it('rejects checksum mismatch and clears buffers on clear()', async () => {
    const full = new Uint8Array([10, 20, 30, 40]);
    const assembler = new ChunkAssembler({
      transferId: 'tr-2',
      name: 'bad.bin',
      size: 4,
      mimeType: 'application/octet-stream',
      totalChunks: 1,
      chunkSize: 4,
      expectedChecksumSha256: 'deadbeef'.repeat(8),
    });
    assembler.addChunk(0, full);

    await expect(assembler.finalize()).rejects.toThrow(/checksum/i);

    assembler.clear();
    expect(assembler.bytesReceived).toBe(0);
    expect(assembler.bufferedChunkCount).toBe(0);
  });

  it('rejects size mismatch, out-of-bounds chunk index, and duplicate chunks', async () => {
    const assembler = new ChunkAssembler({
      transferId: 'tr-3',
      name: 'x.bin',
      size: 8,
      mimeType: 'application/octet-stream',
      totalChunks: 2,
      chunkSize: 4,
    });

    expect(() => assembler.addChunk(2, new Uint8Array([1]))).toThrow(/range|index/i);
    assembler.addChunk(0, new Uint8Array([1, 2, 3, 4]));
    expect(() => assembler.addChunk(0, new Uint8Array([1, 2, 3, 4]))).toThrow(/duplicate/i);
    assembler.addChunk(1, new Uint8Array([5, 6])); // only 6 bytes instead of 8

    await expect(assembler.finalize()).rejects.toThrow(/size/i);
  });

  it('handles zero-byte files cleanly', async () => {
    const empty = new Uint8Array(0);
    const expected = await computeSha256Hex(empty);
    const assembler = new ChunkAssembler({
      transferId: 'tr-empty',
      name: 'empty.txt',
      size: 0,
      mimeType: 'text/plain',
      totalChunks: 0,
      chunkSize: 16384,
      expectedChecksumSha256: expected,
    });

    expect(assembler.isComplete()).toBe(true);
    const verified = await assembler.finalize();
    expect(verified.data.byteLength).toBe(0);
    expect(verified.checksumSha256).toBe(expected);
  });
});

describe('ProgressEstimator', () => {
  it('computes percentage, speed (B/s), and ETA accurately', () => {
    const clock = new FakeClock(0);
    const estimator = new ProgressEstimator('tr-p1', 1000, clock.now);

    expect(estimator.update(0)).toEqual({
      transferId: 'tr-p1',
      bytesTransferred: 0,
      totalBytes: 1000,
      percentage: 0,
      speedBps: 0,
      etaSeconds: null,
    });

    clock.advance(2000);
    const mid = estimator.update(250);
    expect(mid.percentage).toBe(25);
    expect(mid.speedBps).toBe(125);
    expect(mid.etaSeconds).toBe(6);

    clock.advance(6000);
    const done = estimator.update(1000);
    expect(done.percentage).toBe(100);
    expect(done.speedBps).toBe(125);
    expect(done.etaSeconds).toBe(0);
  });

  it('reports 100% immediately for zero-byte transfers', () => {
    const estimator = new ProgressEstimator('tr-zero', 0, () => 0);
    expect(estimator.update(0)).toMatchObject({
      percentage: 100,
      speedBps: 0,
      etaSeconds: 0,
    });
  });
});
