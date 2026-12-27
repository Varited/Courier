import { classifyFileCategory, type FileCategory } from '../transfer/firewall';
import { renameKeepingExtension, splitFileName } from '../transfer/rename';

export interface RenameSuggestion {
  suggestedName: string;
  reason: string;
}

const MESSY_PATTERNS: Array<{ pattern: RegExp; prefix: string; reason: string }> = [
  { pattern: /^IMG[_-]?\d{4,}$/i, prefix: 'photo', reason: 'Replaced generic camera filename' },
  { pattern: /^DSC[_-]?\d{3,}$/i, prefix: 'photo', reason: 'Replaced camera counter filename' },
  { pattern: /^DCIM[_-]?\d+$/i, prefix: 'photo', reason: 'Replaced camera filename' },
  { pattern: /^PXL[_-]?\d{8}[_-]\d+$/i, prefix: 'photo', reason: 'Simplified Pixel camera timestamp' },
  { pattern: /^Screenshot[\s_-]*\d{4}[-_]?\d{2}[-_]?\d{2}/i, prefix: 'screenshot', reason: 'Shortened screenshot filename' },
  { pattern: /^Screen Shot \d{4}-\d{2}-\d{2}/i, prefix: 'screenshot', reason: 'Shortened screenshot filename' },
  { pattern: /^scan[_-]?\d+$/i, prefix: 'document-scan', reason: 'Made scan name descriptive' },
  { pattern: /^Document\s*\(\d+\)$/i, prefix: 'document', reason: 'Cleaned duplicate document label' },
  { pattern: /^Untitled(?:\s*\d+)?$/i, prefix: 'note', reason: 'Replaced generic Untitled name' },
  { pattern: /^[0-9a-f]{24,}$/i, prefix: 'file', reason: 'Replaced random hash filename' },
  { pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, prefix: 'file', reason: 'Replaced random UUID filename' },
  { pattern: /^VID[_-]?\d{4,}$/i, prefix: 'video', reason: 'Replaced generic video filename' },
  { pattern: /^WhatsApp (?:Image|Video|Audio|Document)/i, prefix: 'shared', reason: 'Cleaned WhatsApp export name' },
];

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function todayStamp(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Suggests a cleaner, human-readable filename when a file has a messy camera,
 * screenshot, UUID, or generic name. Returns `null` when the name is already clean.
 */
export function suggestBetterName(
  fileName: string,
  textSnippet?: string,
  now = new Date(),
): RenameSuggestion | null {
  const { base, ext } = splitFileName(fileName);
  const category = classifyFileCategory(fileName);

  // If a text/markdown snippet starts with a heading, derive the name directly from it.
  if (textSnippet) {
    const heading = textSnippet
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^#{1,3}\s+[A-Za-z0-9]/.test(l))
      ?.replace(/^#{1,3}\s+/, '');
    if (heading) {
      const slug = slugify(heading);
      if (slug.length >= 3 && slug !== slugify(base)) {
        return {
          suggestedName: renameKeepingExtension(fileName, slug),
          reason: `Named from heading "${heading.slice(0, 32)}"`,
        };
      }
    }
  }

  for (const rule of MESSY_PATTERNS) {
    if (rule.pattern.test(base)) {
      const label = rule.prefix === 'file' ? category : rule.prefix;
      return {
        suggestedName: `${label}-${todayStamp(now)}${ext}`,
        reason: rule.reason,
      };
    }
  }

  // Collapse ugly repeated spaces / underscores / "copy (2)" noise.
  if (/\s{2,}|_{2,}|\s*\(\d+\)$/.test(base)) {
    const cleaned = slugify(base.replace(/\(\d+\)$/, ''));
    if (cleaned && cleaned !== base) {
      return {
        suggestedName: `${cleaned}${ext}`,
        reason: 'Normalized spacing and duplicate markers',
      };
    }
  }

  return null;
}

/** Suggests a smart ZIP archive name for a batch of multiple files. */
export function suggestBatchArchiveName(
  files: Array<{ name: string; type?: string }>,
  now = new Date(),
): string {
  const counts = new Map<FileCategory, number>();
  for (const f of files) {
    const cat = classifyFileCategory(f.name, f.type);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'files';
  const labelMap: Record<FileCategory, string> = {
    image: 'photos',
    video: 'videos',
    audio: 'audio',
    document: 'docs',
    text: 'notes',
    script: 'code',
    archive: 'archives',
    executable: 'apps',
    other: 'files',
  };
  return `${labelMap[top]}-${todayStamp(now)}.zip`;
}
