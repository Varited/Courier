export interface ChunkAssemblerOptions {
  transferId: string;
  name: string;
  size: number;
  mimeType: string;
  totalChunks: number;
  chunkSize: number;
  expectedChecksumSha256?: string;
}

export interface AssembledFile {
  transferId: string;
  name: string;
  size: number;
  mimeType: string;
  data: Uint8Array;
  checksumSha256: string;
}

/**
 * Computes lowercase hexadecimal SHA-256 digest using Web Crypto (`crypto.subtle`).
 */
export async function computeSha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Reassembles indexed binary chunks, validates bounds/duplicates/total size/SHA-256,
 * and allows explicit buffer garbage-collection via `clear()`.
 */
export class ChunkAssembler {
  readonly transferId: string;
  readonly name: string;
  readonly expectedSize: number;
  readonly mimeType: string;
  readonly totalChunks: number;
  readonly chunkSize: number;
  readonly expectedChecksumSha256?: string;

  private readonly chunks = new Map<number, Uint8Array>();
  private receivedBytes = 0;

  constructor(options: ChunkAssemblerOptions) {
    this.transferId = options.transferId;
    this.name = options.name;
    this.expectedSize = options.size;
    this.mimeType = options.mimeType;
    this.totalChunks = options.totalChunks;
    this.chunkSize = options.chunkSize;
    this.expectedChecksumSha256 = options.expectedChecksumSha256?.toLowerCase();
  }

  get bytesReceived(): number {
    return this.receivedBytes;
  }

  get bufferedChunkCount(): number {
    return this.chunks.size;
  }

  addChunk(chunkIndex: number, payload: Uint8Array): void {
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= this.totalChunks) {
      throw new Error(
        `Chunk index ${chunkIndex} out of range [0, ${Math.max(0, this.totalChunks - 1)}]`,
      );
    }
    if (this.chunks.has(chunkIndex)) {
      throw new Error(`Duplicate chunk received for index ${chunkIndex}`);
    }
    this.chunks.set(chunkIndex, payload.slice());
    this.receivedBytes += payload.byteLength;
  }

  isComplete(): boolean {
    return this.chunks.size === this.totalChunks;
  }

  async finalize(): Promise<AssembledFile> {
    if (!this.isComplete()) {
      throw new Error(
        `Cannot finalize incomplete transfer: received ${this.chunks.size}/${this.totalChunks} chunks`,
      );
    }

    if (this.receivedBytes !== this.expectedSize) {
      throw new Error(
        `File size mismatch: expected ${this.expectedSize} bytes, received ${this.receivedBytes}`,
      );
    }

    const assembled = new Uint8Array(this.expectedSize);
    let offset = 0;
    for (let i = 0; i < this.totalChunks; i += 1) {
      const chunk = this.chunks.get(i);
      if (!chunk) {
        throw new Error(`Missing chunk index ${i}`);
      }
      assembled.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const checksumSha256 = await computeSha256Hex(assembled);
    if (
      this.expectedChecksumSha256 !== undefined &&
      checksumSha256 !== this.expectedChecksumSha256
    ) {
      throw new Error(
        `SHA-256 checksum mismatch: expected ${this.expectedChecksumSha256}, got ${checksumSha256}`,
      );
    }

    return {
      transferId: this.transferId,
      name: this.name,
      size: this.expectedSize,
      mimeType: this.mimeType,
      data: assembled,
      checksumSha256,
    };
  }

  /**
   * Immediately drops all partial chunk buffers for garbage collection.
   */
  clear(): void {
    this.chunks.clear();
    this.receivedBytes = 0;
  }
}
