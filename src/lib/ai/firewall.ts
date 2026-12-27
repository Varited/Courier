import {
  scanFileMetadata,
  scanFileSource,
  type FirewallLevel,
  type FirewallVerdict,
} from '../transfer/firewall';
import type { BinarySource } from '../transfer/types';

export interface AiFirewallReport {
  verdict: FirewallVerdict;
  /** 0 = completely clean, 100 = critical threat indicators detected. */
  riskScore: number;
  explanation: string;
  signals: string[];
}

interface HeuristicRule {
  pattern: RegExp;
  points: number;
  signal: string;
}

const CONTENT_RULES: HeuristicRule[] = [
  { pattern: /\b(eval|Function)\s*\(\s*(atob|unescape|decodeURIComponent)/i, points: 45, signal: 'Obfuscated dynamic code execution (eval/atob).' },
  { pattern: /powershell(?:\.exe)?\s+[^\n]*(?:-enc|-encodedcommand|-w\s+hidden|bypass)/i, points: 55, signal: 'Hidden or encoded PowerShell execution flag.' },
  { pattern: /\b(Invoke-Expression|IEX)\b/i, points: 40, signal: 'Dynamic PowerShell Invoke-Expression call.' },
  { pattern: /\b(curl|wget)\b[^\n|]*\|\s*(?:ba)?sh\b/i, points: 50, signal: 'Downloads and executes a remote shell script directly.' },
  { pattern: /\/dev\/tcp\/|\bnc\s+-e\b|\bmkfifo\b/i, points: 60, signal: 'Possible reverse shell command.' },
  { pattern: /(?:\/JavaScript|\/JS|\/Launch|\/OpenAction)\b/, points: 35, signal: 'PDF contains embedded script or auto-launch action.' },
  { pattern: /[A-Za-z0-9+/]{160,}={0,2}/, points: 20, signal: 'Contains a long encoded payload blob (Base64-like).' },
  { pattern: /\b(seed phrase|private key|wallet\.dat|login data|keychain|metamask)\b/i, points: 35, signal: 'References sensitive wallet or credential stores.' },
  { pattern: /\b(urgent|verify your account|suspended|wire transfer|click here immediately)\b/i, points: 20, signal: 'Contains phishing-style urgency language.' },
];

/**
 * Pure heuristic AI-assisted firewall analysis on metadata + optional text/header sample.
 * Runs 100% locally — zero bytes ever leave the user's device.
 */
export function analyzeRisk(
  name: string,
  size: number,
  mimeType?: string,
  headerBytes?: Uint8Array,
  textSample?: string,
): AiFirewallReport {
  const base = scanFileMetadata(name, size, mimeType, headerBytes);
  const signals = [...base.reasons];
  let score = base.level === 'block' ? 85 : base.level === 'warn' ? 40 : 0;

  if (textSample) {
    for (const rule of CONTENT_RULES) {
      if (rule.pattern.test(textSample)) {
        score += rule.points;
        signals.push(rule.signal);
      }
    }
  }

  const riskScore = Math.min(100, score);
  let level: FirewallLevel = base.level;
  if (riskScore >= 70) level = 'block';
  else if (riskScore >= 30 && level === 'safe') level = 'warn';

  const explanation =
    level === 'block'
      ? `High risk (${riskScore}/100): ${signals[0] ?? 'Dangerous file signature or spoofing detected.'}`
      : level === 'warn'
        ? `Caution (${riskScore}/100): ${signals[0] ?? 'This file type can execute code or macros.'}`
        : 'No suspicious extensions, spoofing tricks, or risky payload patterns found.';

  return {
    verdict: { ...base, level, reasons: signals },
    riskScore,
    explanation,
    signals,
  };
}

/** Reads up to 16 KB (plus 16-byte header) locally to score risk without loading whole files. */
export async function analyzeFileSource(source: BinarySource): Promise<AiFirewallReport> {
  const base = await scanFileSource(source);
  let textSample: string | undefined;
  let headerBytes: Uint8Array | undefined;

  if (source.size > 0) {
    try {
      headerBytes = new Uint8Array(await source.slice(0, Math.min(16, source.size)).arrayBuffer());
      const inspectText =
        base.category === 'text' ||
        base.category === 'script' ||
        source.name.toLowerCase().endsWith('.pdf') ||
        source.name.toLowerCase().endsWith('.html') ||
        source.name.toLowerCase().endsWith('.svg');
      if (inspectText) {
        const bytes = new Uint8Array(
          await source.slice(0, Math.min(16 * 1024, source.size)).arrayBuffer(),
        );
        textSample = new TextDecoder('latin1').decode(bytes);
      }
    } catch {
      /* read failed — stick to metadata verdict */
    }
  }

  return analyzeRisk(source.name, source.size, source.type, headerBytes, textSample);
}
