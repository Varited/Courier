import { describe, expect, it, beforeEach } from 'vitest';
import {
  buildZipFromFiles,
  crc32,
  inspectBeforeSend,
  inspectZipDirectory,
  missingChunkRanges,
  nextMissingChunk,
  renameKeepingExtension,
  resumeStore,
  sanitizeTransferFileName,
  scanFileMetadata,
  scanFileSource,
  shouldBlockIncoming,
  sniffExecutableMagic,
  SwarmCoordinator,
  withRenamedFile,
  type BinarySource,
} from '../../lib/transfer';

function memSource(name: string, content: string | Uint8Array, type = 'application/octet-stream'): BinarySource {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return {
    name,
    size: bytes.byteLength,
    type,
    slice: (start, end) => ({
      arrayBuffer: async () => bytes.slice(start, end).buffer,
    }),
  };
}

describe('renamable files during sending', () => {
  it('preserves extension when renaming without one and respects explicit extensions', () => {
    expect(renameKeepingExtension('report_final.pdf', 'Q4-budget')).toBe('Q4-budget.pdf');
    expect(renameKeepingExtension('report_final.pdf', 'Q4-budget.docx')).toBe('Q4-budget.docx');
    expect(renameKeepingExtension('README', 'NOTES')).toBe('NOTES');
  });

  it('sanitizes traversal, bidi spoofing, and Windows reserved names', () => {
    expect(sanitizeTransferFileName('../../evil.exe')).toBe('evil.exe');
    expect(sanitizeTransferFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    expect(sanitizeTransferFileName('CON.txt')).toBe('_CON.txt');
  });

  it('wraps BinarySource without copying bytes', async () => {
    const src = memSource('old.txt', 'hello courier', 'text/plain');
    const renamed = withRenamedFile(src, 'new-name');
    expect(renamed.name).toBe('new-name.txt');
    expect(renamed.size).toBe(src.size);
    expect(new TextDecoder().decode(await renamed.slice(0, renamed.size).arrayBuffer())).toBe('hello courier');
  });
});

describe('file firewall and safety scanning', () => {
  it('detects safe documents, warns on executables/scripts, and blocks double-extension & bidi spoofing', () => {
    expect(scanFileMetadata('notes.pdf', 1024, 'application/pdf').level).toBe('safe');
    expect(scanFileMetadata('installer.exe', 4096).level).toBe('warn');
    expect(scanFileMetadata('deploy.sh', 512).level).toBe('warn');
    expect(scanFileMetadata('invoice.pdf.exe', 2048).level).toBe('block');
    expect(scanFileMetadata('photo\u202Egpj.exe', 2048).level).toBe('block');
    expect(scanFileMetadata('shortcut.lnk', 100).level).toBe('block');
  });

  it('catches executable magic bytes disguised under a benign extension', async () => {
    const fakePdf = memSource('receipt.pdf', new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), 'application/pdf');
    expect(sniffExecutableMagic(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toBe('Linux executable (ELF)');
    const verdict = await scanFileSource(fakePdf);
    expect(verdict.level).toBe('block');
    expect(verdict.reasons.some((r) => r.includes('Extension mismatch'))).toBe(true);
  });

  it('enforces strict, balanced, and off policies accurately', () => {
    const warn = scanFileMetadata('setup.exe', 1000);
    const block = scanFileMetadata('doc.pdf.exe', 1000);
    expect(shouldBlockIncoming(warn, 'off')).toBe(false);
    expect(shouldBlockIncoming(block, 'off')).toBe(false);
    expect(shouldBlockIncoming(warn, 'balanced')).toBe(false);
    expect(shouldBlockIncoming(block, 'balanced')).toBe(true);
    expect(shouldBlockIncoming(warn, 'strict')).toBe(true);
    expect(shouldBlockIncoming(block, 'strict')).toBe(true);
  });
});

describe('folders, ZIP creation, and pre-flight inspection without extraction', () => {
  it('computes standard CRC-32 checksums', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('builds a valid ZIP from nested folder paths and inspects its Central Directory safely', async () => {
    const zip = await buildZipFromFiles(
      [
        { path: 'trip/notes.txt', source: memSource('notes.txt', 'hello world', 'text/plain') },
        { path: 'trip/tools/run.exe', source: memSource('run.exe', new Uint8Array([0x4d, 0x5a, 0x00])) },
      ],
      'trip',
    );
    expect(zip.name).toBe('trip.zip');
    const inspection = await inspectZipDirectory(zip);
    expect(inspection).not.toBeNull();
    expect(inspection!.entryCount).toBe(2);
    expect(inspection!.entries.map((e) => e.path)).toEqual(['trip/notes.txt', 'trip/tools/run.exe']);
    expect(inspection!.entries[0].dangerous).toBe(false);
    expect(inspection!.entries[1].dangerous).toBe(true);

    const report = await inspectBeforeSend(zip);
    expect(report.archive?.entryCount).toBe(2);
    expect(report.firewall.level).toBe('warn');
  });

  it('provides safe text snippets without loading whole large files', async () => {
    const note = memSource('hello.md', '# Hello Courier\nSafe preview text.', 'text/markdown');
    const report = await inspectBeforeSend(note);
    expect(report.category).toBe('text');
    expect(report.textSnippet).toContain('# Hello Courier');
  });
});

describe('resumable transfer checkpoints', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists progress and computes compact missing chunk ranges', () => {
    resumeStore.save({
      transferId: 'tx_1',
      peerUserId: 'usr_bob',
      direction: 'incoming',
      fileName: 'big.iso',
      fileSize: 1024 * 1024 * 1024,
      chunkSize: 64 * 1024,
      totalChunks: 10,
      completedChunks: [0, 1, 2, 5, 6],
      bytesReceived: 5 * 64 * 1024,
      updatedAt: Date.now(),
    });
    const loaded = resumeStore.load('tx_1');
    expect(loaded?.fileName).toBe('big.iso');
    expect(nextMissingChunk(loaded!.completedChunks, 10)).toBe(3);
    expect(missingChunkRanges(loaded!.completedChunks, 10)).toEqual([[3, 4], [7, 9]]);
    resumeStore.remove('tx_1');
    expect(resumeStore.load('tx_1')).toBeNull();
  });
});

describe('peer-assisted swarm chunk exchange', () => {
  it('routes chunk requests to peers instead of the sender to reduce sender upload load', () => {
    const totalChunks = 6;
    const swarm = new SwarmCoordinator('swm_1', 'sender', totalChunks, ['peerA', 'peerB', 'peerC']);

    // Seed each peer with 2 distinct chunks from the sender
    for (let i = 0; i < totalChunks; i += 1) {
      const target = ['peerA', 'peerB', 'peerC'][i % 3];
      const plan = swarm.pickNextChunk(target);
      expect(plan).not.toBeNull();
      swarm.recordServed(plan!.sourcePeerId, target, i);
    }

    // Now peers should trade remaining chunks with each other, offloading the sender!
    let guard = 0;
    while (
      (!swarm.hasComplete('peerA') || !swarm.hasComplete('peerB') || !swarm.hasComplete('peerC')) &&
      guard < 50
    ) {
      for (const peer of ['peerA', 'peerB', 'peerC']) {
        const plan = swarm.pickNextChunk(peer);
        if (plan) {
          swarm.recordServed(plan.sourcePeerId, peer, plan.chunkIndex);
        }
      }
      guard += 1;
    }

    const stats = swarm.getStats();
    expect(swarm.hasComplete('peerA')).toBe(true);
    expect(swarm.hasComplete('peerB')).toBe(true);
    expect(swarm.hasComplete('peerC')).toBe(true);
    expect(stats.peerChunksServed).toBeGreaterThan(0);
    expect(stats.uploadOffloadRatio).toBeGreaterThan(0.5);
  });
});
