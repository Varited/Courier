import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { skipWelcome } from '../test-setup';
import App from '../App';
import { getStoredToken } from '../lib/api';

const fetchMock = vi.fn();

/** jsdom has no real WebSockets — stay silent so the live signaling client never dials out. */
class SilentWebSocket {
  readyState = 0;
  onopen: unknown = null;
  onmessage: unknown = null;
  onerror: unknown = null;
  onclose: unknown = null;
  constructor(_url: string) {
    /* never opens */
  }
  send() {}
  close() {}
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const emptyConnections = () =>
  jsonResponse({ connections: [], incoming: [], outgoing: [] });

beforeEach(() => {
  localStorage.clear();
  skipWelcome();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('WebSocket', SilentWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openAuthDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^sign in$/i }));
  return screen.getByRole('dialog');
}

describe('auth UI', () => {
  it('offers sign-in from the header and stays in preview mode while signed out', () => {
    render(<App />);
    expect(screen.getByText('Preview data')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    expect(screen.queryByText(/^@/)).not.toBeInTheDocument();
  });

  it('signs in with email and password and switches to live mode', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith('/api/v1/auth/login')) {
        return Promise.resolve(
          jsonResponse({
            token: 'jwt.live',
            user: { id: 'usr_ada', email: 'ada@example.com', username: 'ada', email_verified: true },
            device: { id: 'dev_1', device_name: 'Web' },
            expires_at_ms: 1,
          }),
        );
      }
      if (u.endsWith('/api/v1/connections')) return Promise.resolve(emptyConnections());
      return Promise.resolve(jsonResponse({ error: `unexpected ${u}` }, 500));
    });

    render(<App />);
    const dialog = await openAuthDialog(user);
    expect(within(dialog).getByRole('heading', { name: /sign in to courier/i })).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Email'), 'ada@example.com');
    await user.type(within(dialog).getByLabelText('Password'), 'supersecret1');
    await user.click(within(dialog).getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(getStoredToken()).toBe('jwt.live');
    expect(screen.getByText('@ada')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^sign out$/i })).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/v1/connections'))).toBe(
        true,
      ),
    );
  });

  it('registers, verifies with the dev token, and signs in', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith('/api/v1/auth/register')) {
        return Promise.resolve(
          jsonResponse(
            {
              user: { id: 'usr_ada', email: 'ada@example.com', username: 'ada', email_verified: false },
              verification_sent: true,
              dev_token: 'devtok123',
            },
            201,
          ),
        );
      }
      if (u.endsWith('/api/v1/auth/verify')) {
        return Promise.resolve(
          jsonResponse({
            user: { id: 'usr_ada', email: 'ada@example.com', username: 'ada', email_verified: true },
          }),
        );
      }
      if (u.endsWith('/api/v1/auth/login')) {
        return Promise.resolve(
          jsonResponse({
            token: 'jwt.after-verify',
            user: { id: 'usr_ada', email: 'ada@example.com', username: 'ada', email_verified: true },
            device: { id: 'dev_1', device_name: 'Web' },
            expires_at_ms: 1,
          }),
        );
      }
      if (u.endsWith('/api/v1/connections')) return Promise.resolve(emptyConnections());
      return Promise.resolve(jsonResponse({ error: `unexpected ${u}` }, 500));
    });

    render(<App />);
    const dialog = await openAuthDialog(user);

    await user.click(within(dialog).getByRole('button', { name: /create an account/i }));
    expect(within(dialog).getByRole('heading', { name: /create your account/i })).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Email'), 'ada@example.com');
    await user.type(within(dialog).getByLabelText('Username'), 'ada');
    await user.type(within(dialog).getByLabelText('Password'), 'supersecret1');
    await user.click(within(dialog).getByRole('button', { name: /^create account$/i }));

    // Verify step appears with the local dev token prefilled.
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Verification code')).toHaveValue('devtok123'),
    );
    await user.click(within(dialog).getByRole('button', { name: /^verify email$/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('@ada')).toBeInTheDocument();
    expect(getStoredToken()).toBe('jwt.after-verify');
  });
});
