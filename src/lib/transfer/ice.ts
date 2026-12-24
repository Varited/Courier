import type { IceServerEntry, IceServersResponse } from './types';

export interface FetchIceServersOptions {
  baseUrl: string;
  authToken?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Fetches STUN + Metered.ca TURN ICE configuration from Courier's backend
 * (`GET /api/v1/rtc/ice-servers`).
 */
export async function fetchIceServers(
  options: FetchIceServersOptions,
): Promise<IceServerEntry[]> {
  const normalizedBase = options.baseUrl.replace(/\/+$/, '');
  const url = `${normalizedBase}/api/v1/rtc/ice-servers`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.authToken) {
    headers.Authorization = `Bearer ${options.authToken}`;
  }

  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(url, {
    method: 'GET',
    headers,
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch ICE servers (HTTP ${response.status})`);
  }

  const payload = (await response.json()) as Partial<IceServersResponse>;
  if (!Array.isArray(payload.ice_servers) || payload.ice_servers.length === 0) {
    throw new Error('Server returned an empty ICE server configuration');
  }

  return payload.ice_servers;
}

/** Whether there is a TURN server to fall back to. */
export function hasRelay(iceServers: IceServerEntry[]): boolean {
  return iceServers.some((server) => [server.urls].flat().some((url) => /^turns?:/i.test(url)));
}

/**
 * How the connection really runs, read from the pair of addresses in use.
 * `null` while the browser cannot tell.
 */
export function routeFromStats(stats: Map<string, unknown> | RTCStatsReport): 'direct' | 'relay' | null {
  type Entry = Record<string, unknown> & { type?: string };
  const byId = new Map<string, Entry>();
  (stats as Map<string, unknown>).forEach((entry, id) => byId.set(id, entry as Entry));
  const entries = [...byId.values()];
  const chosen = entries.find((entry) => entry.type === 'transport' && entry.selectedCandidatePairId);
  const pair =
    byId.get(String(chosen?.selectedCandidatePairId)) ??
    // Firefox marks the pair itself. Older WebKit says neither.
    entries.find((entry) => entry.type === 'candidate-pair' && entry.selected) ??
    entries.find((entry) => entry.type === 'candidate-pair' && entry.nominated && entry.state === 'succeeded');
  if (!pair) return null;
  const ends = [pair.localCandidateId, pair.remoteCandidateId].map((id) => byId.get(String(id))?.candidateType);
  if (ends.every((type) => type === undefined)) return null;
  return ends.includes('relay') ? 'relay' : 'direct';
}

export function buildRtcConfiguration(
  iceServers: IceServerEntry[],
  overrides?: Omit<RTCConfiguration, 'iceServers'>,
): RTCConfiguration {
  return {
    ...overrides,
    iceServers: iceServers.map((entry) => {
      const server: RTCIceServer = { urls: entry.urls };
      if (entry.username !== undefined) server.username = entry.username;
      if (entry.credential !== undefined) server.credential = entry.credential;
      return server;
    }),
  };
}
