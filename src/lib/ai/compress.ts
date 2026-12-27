import { classifyFileCategory } from '../transfer/firewall';
import type { BinarySource } from '../transfer/types';

export interface CompressionSuggestion {
  recommended: boolean;
  estimatedSavedRatio: number;
  estimatedSizeBytes: number;
  reason: string;
}

const ALREADY_COMPRESSED = new Set([
  'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'jpg', 'jpeg', 'webp', 'avif',
  'mp4', 'mkv', 'mov', 'webm', 'mp3', 'aac', 'm4a', 'opus', 'flac', 'png',
]);

const HIGHLY_COMPRESSIBLE = new Set([
  'txt', 'log', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'sql', 'md', 'html', 'css',
  'js', 'ts', 'tsx', 'rs', 'go', 'c', 'cpp', 'bmp', 'wav', 'tiff', 'svg',
]);

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Estimates whether compressing a file before sending saves meaningful bandwidth/time.
 */
export function evaluateCompression(name: string, size: number): CompressionSuggestion {
  if (size < 64 * 1024) {
    return {
      recommended: false,
      estimatedSavedRatio: 0,
      estimatedSizeBytes: size,
      reason: 'File is already small.',
    };
  }
  const ext = extOf(name);
  if (ALREADY_COMPRESSED.has(ext)) {
    return {
      recommended: false,
      estimatedSavedRatio: 0.02,
      estimatedSizeBytes: size,
      reason: `.${ext} is already compressed.`,
    };
  }
  if (HIGHLY_COMPRESSIBLE.has(ext)) {
    const ratio = ext === 'bmp' || ext === 'wav' ? 0.45 : 0.65;
    return {
      recommended: true,
      estimatedSavedRatio: ratio,
      estimatedSizeBytes: Math.round(size * (1 - ratio)),
      reason: `${classifyFileCategory(name)} files shrink ~${Math.round(ratio * 100)}% with gzip.`,
    };
  }
  if (size >= 25 * 1024 * 1024) {
    return {
      recommended: true,
      estimatedSavedRatio: 0.2,
      estimatedSizeBytes: Math.round(size * 0.8),
      reason: 'Large file — compressing may cut transfer time.',
    };
  }
  return {
    recommended: false,
    estimatedSavedRatio: 0.1,
    estimatedSizeBytes: Math.round(size * 0.9),
    reason: 'Modest compression gain expected.',
  };
}

/** Compresses a `BinarySource` on-device using native `CompressionStream('gzip')` when available. */
export async function compressSourceGzip(source: BinarySource): Promise<BinarySource> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('Compression is not supported in this runtime.');
  }
  const raw = await source.slice(0, source.size).arrayBuffer();
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const name = source.name.toLowerCase().endsWith('.gz') ? source.name : `${source.name}.gz`;
  return {
    name,
    size: compressed.byteLength,
    type: 'application/gzip',
    slice: (start, end) => ({
      arrayBuffer: async () => compressed.slice(start, end).buffer,
    }),
  };
}
