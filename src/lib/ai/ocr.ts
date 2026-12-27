import { classifyFileCategory } from '../transfer/firewall';
import type { BinarySource } from '../transfer/types';

export interface OcrResult {
  text: string;
  source: 'text' | 'pdf-stream' | 'native-ocr' | 'unavailable';
  truncated: boolean;
}

const MAX_READ_BYTES = 64 * 1024;
const MAX_OUTPUT_CHARS = 1200;

interface NativeTextDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

/**
 * Extracts readable/searchable text directly on-device with zero external downloads:
 * - Plain text, code, SVG, HTML, JSON, CSV via bounded `slice()` read.
 * - Basic printable text runs inside PDF content headers.
 * - Native Chromium/WebView2/Android `TextDetector` OCR on images when available.
 */
export async function extractQuickText(source: BinarySource): Promise<OcrResult> {
  const category = classifyFileCategory(source.name, source.type);
  const lower = source.name.toLowerCase();

  if (category === 'text' || lower.endsWith('.svg') || lower.endsWith('.html') || lower.endsWith('.xml')) {
    const bytes = new Uint8Array(
      await source.slice(0, Math.min(MAX_READ_BYTES, source.size)).arrayBuffer(),
    );
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
    const cleaned = lower.endsWith('.html') || lower.endsWith('.svg') || lower.endsWith('.xml')
      ? decoded.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : decoded;
    return {
      text: cleaned.slice(0, MAX_OUTPUT_CHARS),
      source: 'text',
      truncated: cleaned.length > MAX_OUTPUT_CHARS || source.size > MAX_READ_BYTES,
    };
  }

  if (lower.endsWith('.pdf')) {
    const bytes = new Uint8Array(
      await source.slice(0, Math.min(MAX_READ_BYTES, source.size)).arrayBuffer(),
    );
    const latin = new TextDecoder('latin1').decode(bytes);
    const matches = latin.match(/\(([A-Za-z0-9 ,.:;!?'"-]{4,})\)/g) ?? [];
    const text = matches
      .map((m) => m.slice(1, -1))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > 0) {
      return {
        text: text.slice(0, MAX_OUTPUT_CHARS),
        source: 'pdf-stream',
        truncated: text.length > MAX_OUTPUT_CHARS || source.size > MAX_READ_BYTES,
      };
    }
  }

  if (category === 'image' && typeof globalThis !== 'undefined' && 'TextDetector' in globalThis && typeof createImageBitmap === 'function') {
    try {
      const Detector = (globalThis as unknown as { TextDetector: new () => NativeTextDetector }).TextDetector;
      const detector = new Detector();
      const buf = await source.slice(0, source.size).arrayBuffer();
      const bitmap = await createImageBitmap(new Blob([buf], { type: source.type || 'image/png' }));
      const detected = await detector.detect(bitmap);
      const text = detected.map((d) => d.rawValue ?? '').filter(Boolean).join('\n').trim();
      return {
        text: text.slice(0, MAX_OUTPUT_CHARS),
        source: 'native-ocr',
        truncated: text.length > MAX_OUTPUT_CHARS,
      };
    } catch {
      /* fall through to unavailable */
    }
  }

  return {
    text: '',
    source: 'unavailable',
    truncated: false,
  };
}
