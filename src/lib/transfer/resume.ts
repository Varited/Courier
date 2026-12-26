export const RESUME_STORAGE_KEY = 'courier.resume.v1';

export interface ResumeCheckpoint {
  transferId: string;
  peerUserId: string;
  direction: 'outgoing' | 'incoming';
  fileName: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  completedChunks: number[];
  bytesReceived: number;
  updatedAt: number;
}

/** Returns the lowest chunk index not yet received, or `totalChunks` if complete. */
export function nextMissingChunk(completed: Iterable<number>, totalChunks: number): number {
  const seen = completed instanceof Set ? completed : new Set(completed);
  for (let i = 0; i < totalChunks; i += 1) {
    if (!seen.has(i)) return i;
  }
  return totalChunks;
}

/**
 * Compacts missing chunk indices into inclusive `[start, end]` ranges so a
 * receiver resuming a 1 GB transfer sends a tiny message instead of 65k indices.
 */
export function missingChunkRanges(
  completed: Iterable<number>,
  totalChunks: number,
): Array<[number, number]> {
  const seen = completed instanceof Set ? completed : new Set(completed);
  const ranges: Array<[number, number]> = [];
  let start: number | null = null;
  for (let i = 0; i < totalChunks; i += 1) {
    if (!seen.has(i)) {
      if (start === null) start = i;
    } else if (start !== null) {
      ranges.push([start, i - 1]);
      start = null;
    }
  }
  if (start !== null) ranges.push([start, totalChunks - 1]);
  return ranges;
}

function readAll(): Record<string, ResumeCheckpoint> {
  try {
    const raw = JSON.parse(localStorage.getItem(RESUME_STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, ResumeCheckpoint>) : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, ResumeCheckpoint>): void {
  try {
    localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* storage quota full or unavailable */
  }
}

/**
 * Persists interrupted transfer progress so users can resume from the last
 * verified chunk instead of restarting a 1 GB transfer from byte 0.
 */
export const resumeStore = {
  save(checkpoint: ResumeCheckpoint): void {
    const all = readAll();
    all[checkpoint.transferId] = checkpoint;
    writeAll(all);
  },

  load(transferId: string): ResumeCheckpoint | null {
    return readAll()[transferId] ?? null;
  },

  list(): ResumeCheckpoint[] {
    return Object.values(readAll()).sort((a, b) => b.updatedAt - a.updatedAt);
  },

  remove(transferId: string): void {
    const all = readAll();
    if (!(transferId in all)) return;
    delete all[transferId];
    writeAll(all);
  },

  clear(): void {
    try {
      localStorage.removeItem(RESUME_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  },
};
