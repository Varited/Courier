import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  ApiError,
  getServerBaseUrl,
  getStoredToken,
  getStoredUser,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
} from '../lib/api';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('logs in, persists the session, and posts to the auth endpoint', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        token: 'jwt.abc.def',
        user: { id: 'usr_ada', email: 'ada@example.com', username: 'ada', email_verified: true },
        device: { id: 'dev_1', device_name: 'Web' },
        expires_at_ms: 123,
      }),
    );

    const session = await api.login({ email: 'Ada@Example.com', password: 'supersecret1' });

    expect(session.token).toBe('jwt.abc.def');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${getServerBaseUrl()}/api/v1/auth/login`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'Ada@Example.com',
      password: 'supersecret1',
    });
    expect(getStoredToken()).toBe('jwt.abc.def');
    expect(getStoredUser()?.username).toBe('ada');
    expect(localStorage.getItem(USER_STORAGE_KEY)).toContain('usr_ada');
  });

  it('attaches the bearer token to authenticated requests', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-123');
    fetchMock.mockResolvedValue(
      jsonResponse({ connections: [], incoming: [], outgoing: [] }),
    );

    await api.listConnections();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${getServerBaseUrl()}/api/v1/connections`);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-123');
  });

  it('surfaces server errors as ApiError with status and message', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'email already registered' }, 409));

    const error = await api
      .register({ email: 'a@example.com', username: 'alice', password: 'supersecret1' })
      .then(() => null)
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe('email already registered');
    expect(getStoredToken()).toBeNull();
  });

  it('clears the stored session on logout', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-1');
    localStorage.setItem(
      USER_STORAGE_KEY,
      JSON.stringify({ id: 'usr_1', email: 'a@example.com', username: 'a', email_verified: true }),
    );
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await api.logout();

    expect(getStoredToken()).toBeNull();
    expect(getStoredUser()).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${getServerBaseUrl()}/api/v1/auth/logout`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
  });
});
