import type { BinarySource } from './types';

export type FirewallPolicy = 'strict' | 'balanced' | 'off';
export type FirewallLevel = 'safe' | 'warn' | 'block';
export type FileCategory =
  | 'executable'
  | 'script'
  | 'archive'
  | 'document'
  | 'image'
  | 'video'
  | 'audio'
  | 'text'
  | 'other';

export interface FirewallVerdict {
  level: FirewallLevel;
  category: FileCategory;
  reasons: string[];
  magicMatch?: string;
}

const BIDI_SPOOF = /[\u202A-\u202E\u2066-\u2069]/;

const EXECUTABLE_EXTS = new Set([
  'exe', 'msi', 'msp', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'drv',
  'app', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'dex', 'jar', 'class',
  'elf', 'so', 'dylib', 'lnk', 'url', 'reg', 'hta',
]);

const SCRIPT_EXTS = new Set([
  'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'pl', 'php', 'macro',
]);

const ARCHIVE_EXTS = new Set(['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'iso']);
const DOCUMENT_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'rtf', 'docm', 'xlsm', 'pptm']);
const MACRO_OFFICE_EXTS = new Set(['docm', 'xlsm', 'pptm', 'dotm', 'xltm']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic']);
const VIDEO_EXTS = new Set(['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus']);
const TEXT_EXTS = new Set(['txt', 'md', 'json', 'csv', 'tsv', 'log', 'xml', 'yaml', 'yml', 'toml', 'ini', 'ts', 'tsx', 'rs', 'go', 'c', 'cpp', 'h', 'css', 'html']);

const BENIGN_BEFORE_EXEC = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'jpg', 'jpeg', 'png', 'gif', 'mp4', 'mp3', 'zip',
]);

function extensionOf(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function classifyFileCategory(name: string, mimeType?: string): FileCategory {
  const ext = extensionOf(name);
  if (EXECUTABLE_EXTS.has(ext)) return 'executable';
  if (SCRIPT_EXTS.has(ext)) return 'script';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (DOCUMENT_EXTS.has(ext)) return 'document';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (TEXT_EXTS.has(ext)) return 'text';
  if (mimeType?.startsWith('image/')) return 'image';
  if (mimeType?.startsWith('video/')) return 'video';
  if (mimeType?.startsWith('audio/')) return 'audio';
  if (mimeType?.startsWith('text/')) return 'text';
  return 'other';
}

/**
 * Checks raw header bytes (first 16 bytes) for executable signatures so
 * disguised binaries (e.g. `photo.jpg` containing a Windows PE/MZ header) are caught.
 */
export function sniffExecutableMagic(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return 'Windows executable (PE/MZ)';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return 'Linux executable (ELF)';
  }
  if (bytes.length >= 4) {
    const u32 = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    if (
      u32 === 0xfeedface ||
      u32 === 0xcefaedfe ||
      u32 === 0xfeedfacf ||
      u32 === 0xcffaedfe
    ) {
      return 'macOS executable (Mach-O)';
    }
    if (u32 === 0xcafebabe) {
      return 'Java/Mach-O binary';
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) {
    return 'Executable script (#!)';
  }
  return undefined;
}

/** Pure metadata-only firewall scan (safe to run on receiver before accepting). */
export function scanFileMetadata(
  name: string,
  _size: number,
  mimeType?: string,
  headerBytes?: Uint8Array,
): FirewallVerdict {
  const reasons: string[] = [];
  let level: FirewallLevel = 'safe';
  const raise = (next: FirewallLevel) => {
    const rank: Record<FirewallLevel, number> = { safe: 0, warn: 1, block: 2 };
    if (rank[next] > rank[level]) level = next;
  };

  const base = name.split(/[/\\]/).pop() ?? name;
  const ext = extensionOf(base);
  const category = classifyFileCategory(base, mimeType);

  if (BIDI_SPOOF.test(base)) {
    raise('block');
    reasons.push('Filename contains hidden right-to-left override characters used to spoof extensions.');
  }

  const parts = base.toLowerCase().split('.');
  if (parts.length >= 3) {
    const last = parts[parts.length - 1];
    const prev = parts[parts.length - 2];
    if ((EXECUTABLE_EXTS.has(last) || SCRIPT_EXTS.has(last)) && BENIGN_BEFORE_EXEC.has(prev)) {
      raise('block');
      reasons.push(`Double-extension spoofing detected (.${prev}.${last}).`);
    }
  }

  if (EXECUTABLE_EXTS.has(ext)) {
    raise(ext === 'lnk' || ext === 'scr' || ext === 'pif' || ext === 'hta' ? 'block' : 'warn');
    reasons.push(`Executable file type (.${ext}). Only accept from someone you fully trust.`);
  } else if (SCRIPT_EXTS.has(ext)) {
    raise('warn');
    reasons.push(`Runnable script (.${ext}) can execute commands on your device.`);
  } else if (MACRO_OFFICE_EXTS.has(ext)) {
    raise('warn');
    reasons.push(`Macro-enabled Office document (.${ext}) may contain executable macros.`);
  }

  let magicMatch: string | undefined;
  if (headerBytes && headerBytes.length > 0) {
    magicMatch = sniffExecutableMagic(headerBytes);
    if (magicMatch && category !== 'executable' && category !== 'script') {
      raise('block');
      reasons.push(`Extension mismatch: file starts with ${magicMatch} bytes despite .${ext || 'unknown'} extension.`);
    }
  }

  return { level, category, reasons, magicMatch };
}

/** Reads only the first 16 bytes of a `BinarySource` and runs the firewall check. */
export async function scanFileSource(source: BinarySource): Promise<FirewallVerdict> {
  let header: Uint8Array | undefined;
  if (source.size > 0) {
    try {
      const buf = await source.slice(0, Math.min(16, source.size)).arrayBuffer();
      header = new Uint8Array(buf);
    } catch {
      header = undefined;
    }
  }
  return scanFileMetadata(source.name, source.size, source.type, header);
}

/** Decides whether Courier should block/halt an incoming file under the active policy. */
export function shouldBlockIncoming(verdict: FirewallVerdict, policy: FirewallPolicy): boolean {
  if (policy === 'off') return false;
  if (policy === 'strict') return verdict.level !== 'safe';
  return verdict.level === 'block';
}
