import type { InboxItem, TransferItem } from '../model';
import { classifyFileCategory, type FileCategory } from '../transfer/firewall';
import type { TransferRoute, TransferState } from '../transfer/types';

export interface ParsedSearchQuery {
  categories: FileCategory[];
  extensions: string[];
  states: TransferState[];
  routes: TransferRoute[];
  direction?: 'incoming' | 'outgoing';
  minBytes?: number;
  maxBytes?: number;
  peerTerms: string[];
  textTerms: string[];
  raw: string;
}

const CATEGORY_ALIASES: Record<string, FileCategory> = {
  image: 'image',
  images: 'image',
  photo: 'image',
  photos: 'image',
  pic: 'image',
  pics: 'image',
  picture: 'image',
  pictures: 'image',
  screenshot: 'image',
  screenshots: 'image',
  video: 'video',
  videos: 'video',
  movie: 'video',
  movies: 'video',
  clip: 'video',
  clips: 'video',
  audio: 'audio',
  song: 'audio',
  songs: 'audio',
  music: 'audio',
  doc: 'document',
  docs: 'document',
  document: 'document',
  documents: 'document',
  archive: 'archive',
  archives: 'archive',
  zip: 'archive',
  zips: 'archive',
  script: 'script',
  scripts: 'script',
  code: 'script',
  executable: 'executable',
  app: 'executable',
  apps: 'executable',
  text: 'text',
  note: 'text',
  notes: 'text',
};

const KNOWN_EXTS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'mkv', 'mov', 'mp3', 'wav',
  'zip', 'rar', '7z', 'exe', 'msi', 'apk', 'dmg', 'deb', 'txt', 'md', 'json', 'csv',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'py', 'ts', 'tsx', 'js', 'rs',
]);

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'me', 'my', 'that', 'this', 'with', 'for', 'all', 'files', 'file',
  'sent', 'received', 'show', 'find', 'get', 'by', 'to', 'and', 'or', 'in', 'of',
  'large', 'big', 'small', 'tiny', 'from', 'over', 'under', 'above', 'below', 'than',
  'more', 'less', 'last', 'week', 'today', 'yesterday',
]);

function toBytes(value: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u === 'gb' || u === 'g') return value * 1024 * 1024 * 1024;
  if (u === 'mb' || u === 'm') return value * 1024 * 1024;
  if (u === 'kb' || u === 'k') return value * 1024;
  return value;
}

/**
 * Parses natural-language queries such as:
 * - `"pdf from ada over 10 mb"`
 * - `"failed offline transfers"`
 * - `"large videos"`
 * - `"incoming zips"`
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const query: ParsedSearchQuery = {
    categories: [],
    extensions: [],
    states: [],
    routes: [],
    peerTerms: [],
    textTerms: [],
    raw,
  };
  let working = raw.trim().toLowerCase();
  if (!working) return query;

  // Size comparisons: "over 100 mb", ">50mb", "under 5 kb"
  working = working.replace(
    /\b(?:over|above|larger than|bigger than|greater than|>)\s*(\d+(?:\.\d+)?)\s*(gb|mb|kb|b|g|m|k)\b/gi,
    (_, num, unit) => {
      query.minBytes = toBytes(Number(num), unit);
      return ' ';
    },
  );
  working = working.replace(
    /\b(?:under|below|smaller than|less than|<)\s*(\d+(?:\.\d+)?)\s*(gb|mb|kb|b|g|m|k)\b/gi,
    (_, num, unit) => {
      query.maxBytes = toBytes(Number(num), unit);
      return ' ';
    },
  );

  // Explicit peer hints: "from ada", "to bob"
  working = working.replace(/\bfrom\s+@?([a-z0-9_]{2,})\b/gi, (_, user) => {
    if (!['today', 'yesterday', 'last'].includes(user)) {
      query.peerTerms.push(user.toLowerCase());
      query.direction = 'incoming';
    }
    return ' ';
  });
  working = working.replace(/\bto\s+@?([a-z0-9_]{2,})\b/gi, (_, user) => {
    query.peerTerms.push(user.toLowerCase());
    query.direction = 'outgoing';
    return ' ';
  });

  if (/\b(?:large|big|huge)\b/.test(working) && query.minBytes === undefined) {
    query.minBytes = 50 * 1024 * 1024;
  }
  if (/\b(?:small|tiny)\b/.test(working) && query.maxBytes === undefined) {
    query.maxBytes = 1024 * 1024;
  }

  const tokens = working.split(/\s+/).map((t) => t.replace(/^[.@]+/, '')).filter(Boolean);
  for (const token of tokens) {
    if (token === 'incoming' || token === 'received') {
      query.direction = 'incoming';
    } else if (token === 'outgoing' || token === 'sent') {
      query.direction = 'outgoing';
    } else if (token === 'direct' || token === 'relay' || token === 'offline') {
      query.routes.push(token);
    } else if (
      token === 'failed' ||
      token === 'completed' ||
      token === 'cancelled' ||
      token === 'declined' ||
      token === 'pending' ||
      token === 'expired'
    ) {
      query.states.push(token);
    } else if (token === 'delivered') {
      query.states.push('completed');
    } else if (KNOWN_EXTS.has(token)) {
      query.extensions.push(token);
    } else if (token in CATEGORY_ALIASES) {
      query.categories.push(CATEGORY_ALIASES[token]);
    } else if (!STOP_WORDS.has(token) && token !== 'transfers' && token !== 'transfer') {
      query.textTerms.push(token);
    }
  }

  return query;
}

export function filterTransfers(items: TransferItem[], rawQuery: string): TransferItem[] {
  const q = parseSearchQuery(rawQuery);
  if (!rawQuery.trim()) return items;

  return items.filter((item) => {
    const ext = item.fileName.includes('.') ? item.fileName.split('.').pop()?.toLowerCase() ?? '' : '';
    const cat = classifyFileCategory(item.fileName);
    const peer = item.peer.toLowerCase();
    const hay = `${item.fileName} ${item.peer} ${item.route} ${item.state}`.toLowerCase();

    if (q.direction && item.direction !== q.direction) return false;
    if (q.routes.length > 0 && !q.routes.includes(item.route)) return false;
    if (q.states.length > 0 && !q.states.includes(item.state)) return false;
    if (q.categories.length > 0 && !q.categories.includes(cat)) return false;
    if (q.extensions.length > 0 && !q.extensions.includes(ext)) return false;
    if (q.minBytes !== undefined && item.fileSize < q.minBytes) return false;
    if (q.maxBytes !== undefined && item.fileSize > q.maxBytes) return false;
    if (q.peerTerms.length > 0 && !q.peerTerms.some((p) => peer.includes(p))) return false;
    if (q.textTerms.length > 0 && !q.textTerms.every((t) => hay.includes(t))) return false;
    return true;
  });
}

export function filterInbox(items: InboxItem[], rawQuery: string): InboxItem[] {
  const q = parseSearchQuery(rawQuery);
  if (!rawQuery.trim()) return items;

  return items.filter((item) => {
    const ext = item.fileName.includes('.') ? item.fileName.split('.').pop()?.toLowerCase() ?? '' : '';
    const cat = classifyFileCategory(item.fileName, item.mimeType);
    const peer = item.from.toLowerCase();
    const hay = `${item.fileName} ${item.from} ${item.route}`.toLowerCase();

    if (q.routes.length > 0 && !q.routes.includes(item.route)) return false;
    if (q.categories.length > 0 && !q.categories.includes(cat)) return false;
    if (q.extensions.length > 0 && !q.extensions.includes(ext)) return false;
    if (q.minBytes !== undefined && item.fileSize < q.minBytes) return false;
    if (q.maxBytes !== undefined && item.fileSize > q.maxBytes) return false;
    if (q.peerTerms.length > 0 && !q.peerTerms.some((p) => peer.includes(p))) return false;
    if (q.textTerms.length > 0 && !q.textTerms.every((t) => hay.includes(t))) return false;
    return true;
  });
}
