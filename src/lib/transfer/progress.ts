import type { TransferProgress } from './types';

/**
 * Estimates real-time throughput (bytes/sec), completion percentage, and ETA.
 */
export class ProgressEstimator {
  private readonly transferId: string;
  private readonly totalBytes: number;
  private readonly now: () => number;
  private readonly startedAt: number;

  constructor(
    transferId: string,
    totalBytes: number,
    now: () => number = () => Date.now(),
  ) {
    this.transferId = transferId;
    this.totalBytes = Math.max(0, totalBytes);
    this.now = now;
    this.startedAt = now();
  }

  update(bytesTransferred: number): TransferProgress {
    const clamped = Math.max(0, Math.min(bytesTransferred, this.totalBytes));
    if (this.totalBytes === 0) {
      return {
        transferId: this.transferId,
        bytesTransferred: 0,
        totalBytes: 0,
        percentage: 100,
        speedBps: 0,
        etaSeconds: 0,
      };
    }

    const percentage = Number(((clamped / this.totalBytes) * 100).toFixed(2));
    const elapsedMs = Math.max(0, this.now() - this.startedAt);
    const speedBps =
      elapsedMs > 0 && clamped > 0 ? clamped / (elapsedMs / 1000) : 0;
    const remaining = this.totalBytes - clamped;
    const etaSeconds =
      remaining === 0 ? 0 : speedBps > 0 ? remaining / speedBps : null;

    return {
      transferId: this.transferId,
      bytesTransferred: clamped,
      totalBytes: this.totalBytes,
      percentage,
      speedBps,
      etaSeconds,
    };
  }
}
