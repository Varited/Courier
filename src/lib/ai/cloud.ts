import { api } from '../api';

export type CloudAiTask = 'summarize' | 'rename' | 'firewall' | 'troubleshoot';

export interface CloudAiInput {
  task: CloudAiTask;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  textSample?: string;
  archiveSummary?: string;
  errorMessage?: string;
}

export interface CloudAiOutput {
  model: string;
  summary?: string;
  suggestedName?: string;
  riskScore?: number;
  riskLevel?: 'safe' | 'warn' | 'block';
  explanation?: string;
  tip?: string;
}

/**
 * Calls the server's Hack Club AI proxy (`POST /api/v1/ai/analyze`).
 * Only sends tiny metadata/snippet previews — never full files.
 * Returns `null` when disabled, offline, unconfigured (`503`), or on error so
 * the caller seamlessly falls back to Courier's on-device rules.
 */
export async function analyzeWithCloudAi(
  input: CloudAiInput,
  enabled: boolean,
): Promise<CloudAiOutput | null> {
  if (!enabled) return null;
  try {
    const res = await api.aiAnalyze({
      task: input.task,
      file_name: input.fileName,
      file_size: input.fileSize,
      mime_type: input.mimeType,
      text_sample: input.textSample?.slice(0, 2000),
      archive_summary: input.archiveSummary,
      error_message: input.errorMessage?.slice(0, 600),
    });
    if (!res.enabled || !res.result) return null;
    return {
      model: res.model,
      summary: res.result.summary,
      suggestedName: res.result.suggested_name,
      riskScore: res.result.risk_score,
      riskLevel: res.result.risk_level,
      explanation: res.result.explanation,
      tip: res.result.tip,
    };
  } catch {
    return null;
  }
}
