/**
 * Thin REST client for the Courier backend (`docs/contracts.md`).
 *
 * - Base URL comes from `VITE_SERVER_URL` (falls back to `http://localhost:8080`
 *   for local development against `cargo run -p courier-server`).
 * - The session token lives in localStorage so the UI can restore a signed-in
 *   user across reloads; every authenticated call attaches `Authorization: Bearer`.
 * - Non-2xx responses throw [`ApiError`] carrying the server's `error` message.
 */

export const TOKEN_STORAGE_KEY = 'courier.auth.token';
export const USER_STORAGE_KEY = 'courier.auth.user';

const DEFAULT_BASE_URL = 'http://localhost:8080';
const API_PREFIX = '/api/v1';

export interface ApiUser {
  id: string;
  email: string;
  username: string;
  email_verified: boolean;
}

export interface AuthSession {
  token: string;
  user: ApiUser;
  device: { id: string; device_name: string };
  expires_at_ms: number;
}

export interface RegisterResult {
  user: ApiUser;
  verification_sent: boolean;
  dev_token?: string;
}

export interface ApiConnection {
  id: string;
  requester_id: string;
  recipient_id: string;
  state: 'pending' | 'accepted' | 'declined';
  peer_id: string;
  peer_username: string | null;
  peer_location?: { lat: number; lon: number; label: string } | null;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface ConnectionLists {
  connections: ApiConnection[];
  incoming: ApiConnection[];
  outgoing: ApiConnection[];
}

export interface LookupUser {
  id: string;
  username: string;
}

/** A file's key, sealed for one device. See `lib/transfer/seal.ts`. */
interface ApiSealedKey {
  key_id: string;
  ephemeral_key: string;
  wrapped_key: string;
}

export interface StartOfflineInput {
  transfer_id: string;
  to_user: string;
  file_name: string;
  file_size: number;
  mime_type?: string;
  sealed_size: number;
  sealed_keys: ApiSealedKey[];
}

export interface StoredFile {
  download_url: string;
  file_size: number;
  sealed_size: number;
  sealed_keys: ApiSealedKey[];
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Resolves the backend base URL: env override, then local dev default. */
export function getServerBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_SERVER_URL || DEFAULT_BASE_URL;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): ApiUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ApiUser;
    return parsed && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function storeSession(session: { token: string; user: ApiUser }): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, session.token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(session.user));
  } catch {
    /* storage unavailable (private mode) — session stays in memory only */
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = options.token === undefined ? getStoredToken() : options.token;
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${getServerBaseUrl()}${API_PREFIX}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the Courier server');
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

/** Free hosting puts an idle server to sleep. Any request wakes it, in about a minute. */
export async function wakeServer(): Promise<void> {
  try {
    await fetch(`${getServerBaseUrl()}/health`);
  } catch {
    /* whoever signs in hears about it then */
  }
}

export const api = {
  async register(input: { email: string; username: string; password: string }): Promise<RegisterResult> {
    return request<RegisterResult>('/auth/register', { method: 'POST', body: input, token: null });
  },

  async verify(input: { email: string; token: string }): Promise<{ user: ApiUser }> {
    return request<{ user: ApiUser }>('/auth/verify', { method: 'POST', body: input, token: null });
  },

  async login(input: { email: string; password: string; device_name?: string }): Promise<AuthSession> {
    const session = await request<AuthSession>('/auth/login', {
      method: 'POST',
      body: input,
      token: null,
    });
    storeSession(session);
    return session;
  },

  async logout(): Promise<void> {
    try {
      await request<{ ok: boolean }>('/auth/logout', { method: 'POST', body: {} });
    } finally {
      clearSession();
    }
  },

  async listDevices(): Promise<{ devices: Array<{ id: string; device_name: string }> }> {
    return request('/devices');
  },

  async revokeDevice(deviceId: string): Promise<{ revoked: boolean }> {
    return request(`/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
  },

  async lookupUser(username: string): Promise<LookupUser> {
    const result = await request<{ user: LookupUser }>(
      `/users/lookup?username=${encodeURIComponent(username)}`,
    );
    return result.user;
  },

  async listConnections(): Promise<ConnectionLists> {
    return request<ConnectionLists>('/connections');
  },

  async updateLocation(location: { lat: number; lon: number; label: string }): Promise<{
    location: { lat: number; lon: number; label: string };
  }> {
    return request('/location', { method: 'PUT', body: location });
  },

  async requestConnection(username: string): Promise<{ connection: ApiConnection }> {
    return request('/connections/request', { method: 'POST', body: { username } });
  },

  async respondConnection(connectionId: string, accept: boolean): Promise<{ connection: ApiConnection }> {
    return request(`/connections/${encodeURIComponent(connectionId)}/respond`, {
      method: 'POST',
      body: { accept },
    });
  },

  async blockConnection(connectionId: string): Promise<{ blocked: boolean }> {
    return request(`/connections/${encodeURIComponent(connectionId)}/block`, {
      method: 'POST',
      body: {},
    });
  },

  async removeConnection(connectionId: string): Promise<{ removed: boolean }> {
    return request(`/connections/${encodeURIComponent(connectionId)}`, { method: 'DELETE' });
  },

  // Offline delivery
  async putDeviceKey(publicKey: string): Promise<{ key_id: string }> {
    return request('/device-keys', { method: 'PUT', body: { public_key: publicKey } });
  },

  async deviceKeysOf(userId: string): Promise<{ keys: Array<{ key_id: string; public_key: string }> }> {
    return request(`/users/${encodeURIComponent(userId)}/device-keys`);
  },

  async startOffline(input: StartOfflineInput): Promise<{ upload_url: string; expires_at_ms: number }> {
    return request('/offline', { method: 'POST', body: input });
  },

  async completeOffline(transferId: string): Promise<{ expires_at_ms: number }> {
    return request(`/offline/${encodeURIComponent(transferId)}/complete`, { method: 'POST', body: {} });
  },

  async collectOffline(transferId: string): Promise<StoredFile> {
    return request(`/offline/${encodeURIComponent(transferId)}`);
  },

  // Optional AI assistant proxy (Hack Club AI / OpenAI-compatible)
  async aiStatus(): Promise<{ enabled: boolean; model: string }> {
    return request('/ai/status');
  },

  async aiAnalyze(input: {
    task: 'summarize' | 'rename' | 'firewall' | 'troubleshoot';
    file_name: string;
    file_size?: number;
    mime_type?: string;
    text_sample?: string;
    archive_summary?: string;
    error_message?: string;
  }): Promise<{
    enabled: boolean;
    model: string;
    result: {
      summary?: string;
      suggested_name?: string;
      risk_score?: number;
      risk_level?: 'safe' | 'warn' | 'block';
      explanation?: string;
      tip?: string;
    };
  }> {
    return request('/ai/analyze', { method: 'POST', body: input });
  },
};
