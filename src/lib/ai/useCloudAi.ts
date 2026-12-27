import { useEffect, useState } from 'react';
import { api } from '../api';
import type { BinarySource } from '../transfer/types';
import { analyzeWithCloudAi, type CloudAiOutput } from './cloud';

export interface CloudAiStatus {
  enabled: boolean;
  model: string;
}

const cache = new Map<string, CloudAiOutput | null>();

export function clearCloudAiCache() {
  cache.clear();
}

async function cachedAnalyze(key: string, fn: () => Promise<CloudAiOutput | null>): Promise<CloudAiOutput | null> {
  if (cache.has(key)) return cache.get(key) ?? null;
  const result = await fn();
  // Only cache successful responses so transient network failures can retry later.
  if (result) cache.set(key, result);
  return result;
}

/** Checks whether the connected server has Hack Club AI enabled. */
export function useCloudAiStatus(active = true): CloudAiStatus | null {
  const [status, setStatus] = useState<CloudAiStatus | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    api
      .aiStatus()
      .then((res) => {
        if (alive) setStatus({ enabled: Boolean(res.enabled), model: res.model });
      })
      .catch(() => {
        if (alive) setStatus(null);
      });
    return () => {
      alive = false;
    };
  }, [active]);
  return status;
}

export interface CloudInspectResult {
  loading: boolean;
  model?: string;
  summary?: string;
  explanation?: string;
  riskScore?: number;
  riskLevel?: 'safe' | 'warn' | 'block';
}

/** Runs cloud AI summary + risk check on demand (only when the user opens Inspect). */
export function useCloudInspect(
  active: boolean,
  enabled: boolean,
  fileName: string,
  fileSize: number,
  mimeType?: string,
): CloudInspectResult {
  const key = `inspect:${fileName}:${fileSize}:${mimeType ?? ''}`;
  const [state, setState] = useState<CloudInspectResult>({ loading: false });

  useEffect(() => {
    if (!active || !enabled) {
      setState({ loading: false });
      return undefined;
    }
    let alive = true;
    setState((prev) => ({ ...prev, loading: true }));
    void Promise.all([
      cachedAnalyze(`firewall:${key}`, () =>
        analyzeWithCloudAi({ task: 'firewall', fileName, fileSize, mimeType }, true),
      ),
      cachedAnalyze(`summarize:${key}`, () =>
        analyzeWithCloudAi({ task: 'summarize', fileName, fileSize, mimeType }, true),
      ),
    ]).then(([risk, sum]) => {
      if (!alive) return;
      if (!risk && !sum) {
        setState({ loading: false });
        return;
      }
      setState({
        loading: false,
        model: risk?.model ?? sum?.model,
        summary: sum?.summary,
        explanation: risk?.explanation ?? sum?.explanation,
        riskScore: risk?.riskScore,
        riskLevel: risk?.riskLevel,
      });
    });
    return () => {
      alive = false;
    };
  }, [active, enabled, fileName, fileSize, mimeType, key]);

  return state;
}

/** Explains a failed transfer via Hack Club AI when enabled, cached per error string. */
export function useCloudTroubleshoot(
  active: boolean,
  enabled: boolean,
  fileName: string,
  errorMessage?: string,
): { tip?: string; model?: string } {
  const [state, setState] = useState<{ tip?: string; model?: string }>({});

  useEffect(() => {
    if (!active || !enabled || !errorMessage) {
      setState({});
      return undefined;
    }
    let alive = true;
    const key = `troubleshoot:${errorMessage}`;
    void cachedAnalyze(key, () =>
      analyzeWithCloudAi({ task: 'troubleshoot', fileName, errorMessage }, true),
    ).then((res) => {
      if (alive && res?.tip) setState({ tip: res.tip, model: res.model });
    });
    return () => {
      alive = false;
    };
  }, [active, enabled, fileName, errorMessage]);

  return state;
}

/** Optional on-demand cloud AI rename helper for a single selected file. */
export async function requestCloudRename(
  enabled: boolean,
  fileName: string,
  mimeType?: string,
  file?: BinarySource,
): Promise<{ suggestedName: string; explanation?: string; model: string } | null> {
  if (!enabled) return null;
  let textSample: string | undefined;
  if (file && (file.type?.startsWith('text/') || /\.(md|txt|json|csv|log|ts|js|py|rs|html)$/i.test(fileName))) {
    try {
      const buf = await file.slice(0, 1500).arrayBuffer();
      textSample = new TextDecoder().decode(buf);
    } catch {
      textSample = undefined;
    }
  }
  const key = `rename:${fileName}:${file?.size ?? 0}`;
  const res = await cachedAnalyze(key, () =>
    analyzeWithCloudAi({ task: 'rename', fileName, fileSize: file?.size, mimeType, textSample }, true),
  );
  if (!res?.suggestedName) return null;
  return { suggestedName: res.suggestedName, explanation: res.explanation, model: res.model };
}
