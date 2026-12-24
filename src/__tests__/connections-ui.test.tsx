import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { skipWelcome } from '../test-setup';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';

const fetchMock = vi.fn();

class SilentWebSocket {
  readyState = 0;
  onopen: unknown = null;
  onmessage: unknown = null;
  onerror: unknown = null;
  onclose: unknown = null;
  constructor(_url: string) {}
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

interface WireConnection {
  id: string;
  requester_id: string;
  recipient_id: string;
  state: string;
  peer_id: string;
  peer_username: string;
  created_at_ms: number;
  updated_at_ms: number;
}

function wire(
  id: string,
  peerId: string,
  peerUsername: string,
  state: string,
  requesterId: string,
  recipientId: string,
): WireConnection {
  return {
    id,
    requester_id: requesterId,
    recipient_id: recipientId,
    state,
    peer_id: peerId,
    peer_username: peerUsername,
    created_at_ms: 0,
    updated_at_ms: 0,
  };
}

let serverConnections: { connections: WireConnection[]; incoming: WireConnection[]; outgoing: WireConnection[] };

function seedSession() {
  localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-live');
  localStorage.setItem(
    USER_STORAGE_KEY,
    JSON.stringify({ id: 'usr_me', email: 'me@example.com', username: 'me', email_verified: true }),
  );
}

beforeEach(() => {
  localStorage.clear();
  skipWelcome();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('WebSocket', SilentWebSocket);

  serverConnections = {
    connections: [wire('con_acc', 'usr_ada', 'ada', 'accepted', 'usr_me', 'usr_ada')],
    incoming: [wire('con_in', 'usr_bob', 'bob', 'pending', 'usr_bob', 'usr_me')],
    outgoing: [],
  };

  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    if (u.endsWith('/api/v1/connections') && method === 'GET') {
      return Promise.resolve(jsonResponse(serverConnections));
    }
    if (u.endsWith('/api/v1/connections/request')) {
      return Promise.resolve(
        jsonResponse(
          { connection: wire('con_new', 'usr_carol', 'carol', 'pending', 'usr_me', 'usr_carol') },
          201,
        ),
      );
    }
    if (u.includes('/api/v1/users/lookup?username=carol')) {
      return Promise.resolve(jsonResponse({ user: { id: 'usr_carol', username: 'carol' } }));
    }
    if (u.includes('/api/v1/users/lookup')) {
      return Promise.resolve(jsonResponse({ error: 'user not found' }, 404));
    }
    return Promise.resolve(jsonResponse({ ok: true }));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openConnectionsScreen(user: ReturnType<typeof userEvent.setup>) {
  seedSession();
  render(<App />);
  await user.click(screen.getByRole('button', { name: /^connections$/i }));
}

describe('connection management UI', () => {
  it('lists connections and pending requests with their actions', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);

    expect(await screen.findByText('ada')).toBeInTheDocument();
    expect(screen.getByText('bob')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Block' })).toBeInTheDocument();
  });

  it('accepts an incoming request through the API', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);
    await screen.findByText('bob');

    await user.click(screen.getByRole('button', { name: 'Accept' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([u, init]) => String(u).endsWith('/api/v1/connections/con_in/respond'),
      );
      expect(call).toBeTruthy();
      expect((call![1] as RequestInit).method).toBe('POST');
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ accept: true });
    });
    // Optimistically moved out of the pending list.
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
  });

  it('declines an incoming request through the API', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);
    await screen.findByText('bob');

    await user.click(screen.getByRole('button', { name: 'Decline' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([u, init]) => String(u).endsWith('/api/v1/connections/con_in/respond'),
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ accept: false });
    });
  });

  it('removes a connection through the API', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);
    await screen.findByText('ada');

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([u, init]) =>
          String(u).endsWith('/api/v1/connections/con_acc') &&
          (init as RequestInit | undefined)?.method === 'DELETE',
      );
      expect(call).toBeTruthy();
    });
    await waitFor(() => expect(screen.queryByText('ada')).not.toBeInTheDocument());
  });

  it('blocks a connection through the API', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);
    await screen.findByText('ada');

    await user.click(screen.getByRole('button', { name: 'Block' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) =>
        String(u).endsWith('/api/v1/connections/con_acc/block'),
      );
      expect(call).toBeTruthy();
      expect((call![1] as RequestInit).method).toBe('POST');
    });
    await waitFor(() => expect(screen.queryByText('ada')).not.toBeInTheDocument());
  });

  it('looks up an exact username and sends a connection request', async () => {
    const user = userEvent.setup();
    await openConnectionsScreen(user);
    await screen.findByText('ada');

    await user.type(screen.getByPlaceholderText('maya.chen'), 'carol');
    await user.click(screen.getByRole('button', { name: 'Find' }));

    expect(await screen.findByText(/Found exact match: carol/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) =>
        String(u).endsWith('/api/v1/connections/request'),
      );
      expect(call).toBeTruthy();
      expect((call![1] as RequestInit).method).toBe('POST');
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ username: 'carol' });
    });
    expect(await screen.findByText(/Request sent to carol/)).toBeInTheDocument();
  });
});
