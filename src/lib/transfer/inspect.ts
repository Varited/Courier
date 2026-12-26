import {
  scanFileSource,
  type FileCategory,
  type FirewallVerdict,
} from './firewall';
import type { BinarySource } from './types';
import { inspectZipDirectory, type ZipInspection } from './zip';

export interface FileInspection {
  name: string;
  size: number;
  mimeType: string;
  category: FileCategory;
  firewall: FirewallVerdict;
  textSnippet?: string;
  archive?: ZipInspection;
}

const MAX_SNIPPET_BYTES = 2048;

function looksPrintableText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let bad = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) bad += 1;
  }
  return bad / bytes.length < 0.05;
}

/**
 * Generates a safe pre-flight inspection report by peeking ONLY at headers,
 * small text prefixes (≤ 2 KB), and ZIP Central Directories — never reads the
 * whole file into memory, so inspecting a 1 GB+ file is instantaneous.
 */
export async function inspectBeforeSend(source: BinarySource): Promise<FileInspection> {
  const mimeType = source.type || 'application/octet-stream';
  const firewall = await scanFileSource(source);
  const report: FileInspection = {
    name: source.name,
    size: source.size,
    mimeType,
    category: firewall.category,
    firewall,
  };

  if (firewall.category === 'text' && source.size > 0) {
    try {
      const sample = new Uint8Array(
        await source.slice(0, Math.min(MAX_SNIPPET_BYTES, source.size)).arrayBuffer(),
      );
      if (looksPrintableText(sample)) {
        report.textSnippet = new TextDecoder('utf-8', { fatal: false })
          .decode(sample)
          .slice(0, 600);
      }
    } catch {
      /* ignore preview errors */
    }
  }

  if (source.name.toLowerCase().endsWith('.zip') || mimeType === 'application/zip') {
    try {
      const archive = await inspectZipDirectory(source);
      if (archive) {
        report.archive = archive;
        if (archive.suspiciousRatio) {
          report.firewall = {
            ...report.firewall,
            level: 'block',
            reasons: [
              ...report.firewall.reasons,
              `Possible ZIP bomb: ${Math.round(archive.compressionRatio)}x compression ratio.`,
            ],
          };
        } else if (archive.entries.some((e) => e.dangerous)) {
          const flagged = archive.entries.filter((e) => e.dangerous).map((e) => e.path).slice(0, 3);
          report.firewall = {
            ...report.firewall,
            level: report.firewall.level === 'block' ? 'block' : 'warn',
            reasons: [
              ...report.firewall.reasons,
              `Archive contains executable/script files: ${flagged.join(', ')}`,
            ],
          };
        }
      }
    } catch {
      /* non-standard zip or read failure */
    }
  }

  return report;
}
