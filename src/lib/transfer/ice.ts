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
