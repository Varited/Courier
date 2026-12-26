import type { BinarySource } from './types';

const RESERVED_WINDOWS = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;
const RLO_AND_BIDI = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Splits a filename into `{ base, ext }` where `ext` includes the leading dot
 * (empty when there is no extension or the name is a dotfile like `.env`).
 */
export function splitFileName(name: string): { base: string; ext: string } {
  const clean = name.trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return { base: clean, ext: '' };
  return { base: clean.slice(0, dot), ext: clean.slice(dot) };
}

/**
 * Strips path traversal, illegal filesystem chars, bidi spoofing marks, and
 * Windows reserved device names. Mirrors `shell::safe_file_name`.
 */
export function sanitizeTransferFileName(raw: string, fallback = 'file'): string {
  const withoutBidi = raw.replace(RLO_AND_BIDI, '');
  const baseName = withoutBidi.split(/[/\\]/).pop() ?? '';
  const cleaned = baseName
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  const stem = cleaned.split('.')[0] ?? '';
  if (RESERVED_WINDOWS.test(stem)) return `_${cleaned}`;
  return cleaned;
}

/**
 * Renames a file during sending. If the user does not type a file extension,
 * the original extension is preserved automatically so files stay openable.
 */
export function renameKeepingExtension(originalName: string, requestedName: string): string {
  const trimmed = requestedName.trim();
  if (!trimmed) return sanitizeTransferFileName(originalName);
  const sanitized = sanitizeTransferFileName(trimmed, sanitizeTransferFileName(originalName));
  const { ext: originalExt } = splitFileName(originalName);
  const { ext: nextExt } = splitFileName(sanitized);
  if (originalExt && !nextExt) {
    return `${sanitized}${originalExt}`;
  }
  return sanitized;
}

/** Zero-copy wrapper exposing a renamed `BinarySource` without duplicating bytes. */
export function withRenamedFile(source: BinarySource, requestedName: string): BinarySource {
  const name = renameKeepingExtension(source.name, requestedName);
  if (name === source.name) return source;
  return {
    name,
    size: source.size,
    type: source.type,
    slice: (start, end) => source.slice(start, end),
  };
}
