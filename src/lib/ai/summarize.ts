import { formatBytes } from '../format';
import { classifyFileCategory, type FileCategory } from '../transfer/firewall';
import type { FileInspection } from '../transfer/inspect';
import type { BinarySource } from '../transfer/types';
import { inspectBeforeSend } from '../transfer/inspect';

export interface SmartSummary {
  headline: string;
  details: string[];
  category: FileCategory;
}

const INVOICE_RE = /\b(invoice|receipt|bill|amount due|total due|subtotal)\b/i;
const MONEY_RE = /(?:\$|€|£|₹|USD|EUR|INR)\s?[\d,]+(?:\.\d{2})?/i;
const DATE_RE = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?)\b/i;

function summarizeText(snippet: string): string | null {
  const clean = snippet.trim();
  if (!clean) return null;
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const firstHeading = lines.find((l) => /^#{1,3}\s+/.test(l))?.replace(/^#{1,3}\s+/, '');

  if (clean.startsWith('{') || clean.startsWith('[')) {
    try {
      const parsed = JSON.parse(clean) as unknown;
      if (Array.isArray(parsed)) return `JSON array (${parsed.length} items)`;
      if (parsed && typeof parsed === 'object') {
        const keys = Object.keys(parsed as Record<string, unknown>).slice(0, 4);
        return `JSON object with keys: ${keys.join(', ') || 'empty'}`;
      }
    } catch {
      /* truncated snippet — fall back to heuristic */
    }
  }

  if (INVOICE_RE.test(clean)) {
    const amount = clean.match(MONEY_RE)?.[0];
    const date = clean.match(DATE_RE)?.[0];
    const parts = ['Looks like an invoice/receipt'];
    if (amount) parts.push(amount);
    if (date) parts.push(`dated ${date}`);
    return parts.join(', ');
  }

  if (firstHeading) {
    return `"${firstHeading.slice(0, 60)}" (${lines.length}+ lines)`;
  }

  const first = lines[0]?.slice(0, 64) ?? '';
  return first ? `Starts with: "${first}${lines[0] && lines[0].length > 64 ? '…' : ''}"` : null;
}

/**
 * Generates a concise, privacy-first, on-device summary from a `FileInspection`.
 */
export function summarizeInspection(inspection: FileInspection): SmartSummary {
  const details: string[] = [];
  let headline = `${capitalize(inspection.category)} file (${formatBytes(inspection.size)})`;

  if (inspection.archive) {
    const { entryCount, entries, totalUncompressedBytes, suspiciousRatio } = inspection.archive;
    const counts = new Map<FileCategory, number>();
    let dangerCount = 0;
    for (const entry of entries) {
      const cat = classifyFileCategory(entry.path);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
      if (entry.dangerous) dangerCount += 1;
    }
    const breakdown = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([cat, n]) => `${n} ${cat}${n === 1 ? '' : 's'}`)
      .join(' + ');
    headline = `ZIP archive with ${entryCount} item${entryCount === 1 ? '' : 's'}${breakdown ? ` (${breakdown})` : ''}`;
    details.push(`Unpacks to ${formatBytes(totalUncompressedBytes)}.`);
    if (suspiciousRatio) details.push('Extreme compression ratio — possible ZIP bomb.');
    if (dangerCount > 0) details.push(`Contains ${dangerCount} executable or script item${dangerCount === 1 ? '' : 's'}.`);
  } else if (inspection.textSnippet) {
    const textNote = summarizeText(inspection.textSnippet);
    if (textNote) {
      headline = textNote;
      details.push(`${capitalize(inspection.category)} · ${formatBytes(inspection.size)}`);
    }
  } else {
    if (inspection.mimeType && inspection.mimeType !== 'application/octet-stream') {
      details.push(`Format: ${inspection.mimeType}`);
    }
  }

  for (const reason of inspection.firewall.reasons) {
    details.push(reason);
  }

  return { headline, details, category: inspection.category };
}

/** Convenience helper summarizing metadata only (for incoming requests before download). */
export function summarizeIncomingMetadata(name: string, size: number, mimeType?: string): SmartSummary {
  const category = classifyFileCategory(name, mimeType);
  const label = category === 'other' ? 'File' : capitalize(category);
  const details: string[] = [];
  if (mimeType && mimeType !== 'application/octet-stream') {
    details.push(`MIME: ${mimeType}`);
  }
  const ext = name.includes('.') ? name.split('.').pop()?.toUpperCase() : '';
  if (ext) details.push(`Extension: .${ext.toLowerCase()}`);
  if (size >= 250 * 1024 * 1024) {
    details.push('Large transfer — consider resuming if interrupted or using direct Wi-Fi.');
  }
  return {
    headline: `${label} · ${formatBytes(size)}`,
    details,
    category,
  };
}

/** Summarizes a batch of files for ComposeView. */
export function summarizeBatch(files: Array<{ name: string; size: number; type?: string }>): SmartSummary {
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const counts = new Map<FileCategory, number>();
  for (const f of files) {
    const cat = classifyFileCategory(f.name, f.type);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const breakdown = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([cat, n]) => `${n} ${cat}${n === 1 ? '' : 's'}`)
    .join(' + ');
  const topCategory = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'other';
  return {
    headline: `${files.length} files (${breakdown}) · ${formatBytes(totalBytes)}`,
    details: [],
    category: topCategory,
  };
}

export async function inspectAndSummarize(source: BinarySource): Promise<SmartSummary> {
  const inspection = await inspectBeforeSend(source);
  return summarizeInspection(inspection);
}

function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}
