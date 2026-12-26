import { scanFileMetadata } from './firewall';
import type { BinarySource } from './types';

export interface ZipInputEntry {
  /** Relative path inside the archive, e.g. `photos/sunset.jpg`. */
  path: string;
  source: BinarySource;
}

export interface ZipEntryInspection {
  path: string;
  compressedSize: number;
  uncompressedSize: number;
  dangerous: boolean;
}

export interface ZipInspection {
  entryCount: number;
  totalUncompressedBytes: number;
  compressionRatio: number;
  suspiciousRatio: boolean;
  entries: ZipEntryInspection[];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array, initial = 0): number {
  let c = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function normalizeZipPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = cleaned.split('/').filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/') || 'file';
}

function dosDateTime(date = new Date()): { time: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    (Math.floor(date.getSeconds() / 2) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { time, dosDate };
}

/**
 * Pure zero-dependency PKZIP builder (`STORE` method, UTF-8 filenames, CRC-32).
 * Produces archives extractable by Windows Explorer, macOS Finder, Linux unzip,
 * and Android Files without pulling any external npm package.
 */
export async function buildZipFromFiles(
  entries: ZipInputEntry[],
  archiveName = 'folder.zip',
): Promise<BinarySource> {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const centralRecords: Uint8Array[] = [];
  let offset = 0;
  const { time, dosDate } = dosDateTime();

  for (const entry of entries) {
    const path = normalizeZipPath(entry.path);
    const nameBytes = encoder.encode(path);
    const dataBuf = await entry.source.slice(0, entry.source.size).arrayBuffer();
    const dataBytes = new Uint8Array(dataBuf);
    const checksum = crc32(dataBytes);
    const size = dataBytes.byteLength;

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // STORE method
    lv.setUint16(10, time, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lv.setUint16(28, 0, true); // extra len
    localHeader.set(nameBytes, 30);

    chunks.push(localHeader);
    chunks.push(dataBytes);

    // Central directory header (46 bytes + name)
    const cd = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, time, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint16(30, 0, true); // extra len
    cv.setUint16(32, 0, true); // comment len
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // relative offset
    cd.set(nameBytes, 46);
    centralRecords.push(cd);

    offset += localHeader.byteLength + size;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const cd of centralRecords) {
    chunks.push(cd);
    cdSize += cd.byteLength;
  }

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralRecords.length, true);
  ev.setUint16(10, centralRecords.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);
  ev.setUint16(20, 0, true);
  chunks.push(eocd);

  const totalSize = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const merged = new Uint8Array(totalSize);
  let writePos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, writePos);
    writePos += chunk.byteLength;
  }
  const name = archiveName.toLowerCase().endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  return {
    name,
    size: merged.byteLength,
    type: 'application/zip',
    slice: (start, end) => ({
      arrayBuffer: async () => merged.slice(start, end).buffer,
    }),
  };
}

/**
 * Inspects a ZIP archive's Central Directory via bounded `slice()` reads ONLY
 * (never decompresses or extracts any file!), catching zip-bombs and dangerous
 * embedded executables before a recipient accepts the transfer.
 */
export async function inspectZipDirectory(
  source: BinarySource,
  maxEntries = 100,
): Promise<ZipInspection | null> {
  if (source.size < 22) return null;
  const tailLen = Math.min(source.size, 65_557);
  const tailStart = source.size - tailLen;
  const tailBytes = new Uint8Array(await source.slice(tailStart, source.size).arrayBuffer());
  const tv = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

  let eocdOffset = -1;
  for (let i = tailBytes.byteLength - 22; i >= 0; i -= 1) {
    if (tv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = tv.getUint16(eocdOffset + 10, true);
  const cdSize = tv.getUint32(eocdOffset + 12, true);
  const cdOffset = tv.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > source.size || cdSize > 16 * 1024 * 1024) return null;

  const cdBytes = new Uint8Array(await source.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cv = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
  const decoder = new TextDecoder();

  const entries: ZipEntryInspection[] = [];
  let totalUncompressedBytes = 0;
  let pos = 0;

  while (pos + 46 <= cdBytes.byteLength && entries.length < totalEntries) {
    if (cv.getUint32(pos, true) !== 0x02014b50) break;
    const compressedSize = cv.getUint32(pos + 20, true);
    const uncompressedSize = cv.getUint32(pos + 24, true);
    const nameLen = cv.getUint16(pos + 28, true);
    const extraLen = cv.getUint16(pos + 30, true);
    const commentLen = cv.getUint16(pos + 32, true);
    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdBytes.byteLength) break;

    const path = decoder.decode(cdBytes.subarray(pos + 46, pos + 46 + nameLen));
    totalUncompressedBytes += uncompressedSize;
    if (entries.length < maxEntries) {
      const verdict = scanFileMetadata(path, uncompressedSize);
      entries.push({
        path,
        compressedSize,
        uncompressedSize,
        dangerous: verdict.level !== 'safe',
      });
    }
    pos = nextPos;
  }

  const compressionRatio = source.size > 0 ? totalUncompressedBytes / source.size : 1;
  return {
    entryCount: totalEntries,
    totalUncompressedBytes,
    compressionRatio,
    suspiciousRatio: compressionRatio > 100 && totalUncompressedBytes > 50 * 1024 * 1024,
    entries,
  };
}
