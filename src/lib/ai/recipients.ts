import type { ConnectionPerson } from '../model';
import { classifyFileCategory, type FileCategory } from '../transfer/firewall';

const STORAGE_KEY = 'courier.ai.recipients.v1';

interface AffinityRecord {
  peer: string;
  category: FileCategory;
  ext: string;
  count: number;
  lastSentAt: number;
}

function readRecords(): AffinityRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as AffinityRecord[]) : [];
  } catch {
    return [];
  }
}

function writeRecords(records: AffinityRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records.slice(-200)));
  } catch {
    /* ignore storage errors */
  }
}

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Records a send locally so future suggestions learn who gets which file types. */
export function recordRecipientChoice(peerUsername: string, fileName: string, now = Date.now()): void {
  const category = classifyFileCategory(fileName);
  const ext = extOf(fileName);
  const records = readRecords();
  const existing = records.find(
    (r) => r.peer === peerUsername && r.category === category && r.ext === ext,
  );
  if (existing) {
    existing.count += 1;
    existing.lastSentAt = now;
  } else {
    records.push({ peer: peerUsername, category, ext, count: 1, lastSentAt: now });
  }
  writeRecords(records);
}

/**
 * Ranks connections for a given file using online status, past category/extension
 * affinity, and exponential recency decay (half-life ~14 days).
 */
export function suggestRecipients(
  connections: ConnectionPerson[],
  fileName?: string,
  now = Date.now(),
): { ordered: ConnectionPerson[]; topSuggestion: string | null } {
  if (connections.length === 0) return { ordered: [], topSuggestion: null };
  const records = readRecords();
  const targetCat = fileName ? classifyFileCategory(fileName) : null;
  const targetExt = fileName ? extOf(fileName) : '';
  const halfLifeMs = 14 * 24 * 60 * 60 * 1000;

  const scores = new Map<string, number>();
  for (const person of connections) {
    let score = person.online ? 0.5 : 0;
    for (const r of records) {
      if (r.peer !== person.username) continue;
      const decay = Math.pow(0.5, Math.max(0, now - r.lastSentAt) / halfLifeMs);
      let weight = 1;
      if (targetCat && r.category === targetCat) weight += 2.5;
      if (targetExt && r.ext === targetExt) weight += 1.5;
      score += r.count * weight * decay;
    }
    scores.set(person.username, score);
  }

  const ordered = [...connections].sort((a, b) => (scores.get(b.username) ?? 0) - (scores.get(a.username) ?? 0));
  const best = ordered[0];
  const hasLearnedHistory = records.length > 0 && (scores.get(best.username) ?? 0) > 1;
  return {
    ordered,
    topSuggestion: hasLearnedHistory ? best.username : null,
  };
}
