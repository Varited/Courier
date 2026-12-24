import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { skipWelcome } from '../test-setup';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';

type Listener = (payload: unknown) => void;

const live = vi.hoisted(() => ({
  listeners: new Map<string, (payload: never) => void>(),
  initiateTransfer: vi.fn(),
}));

vi.mock('../lib/transfer/live', () => ({
  createLiveTransferController: () => ({
    controller: {
      on: (event: string, listener: (payload: never) => void) => {
        live.listeners.set(event, listener);
        return () => live.listeners.delete(event);
      },
      initiateTransfer: live.initiateTransfer,
      cancelTransfer: vi.fn().mockResolvedValue(undefined),
    },
    signaling: { onMessage: () => () => undefined },
    dispose: () => undefined,
  }),
}));

const emit = (event: string, payload: unknown) =>
  act(() => (live.listeners.get(event) as Listener | undefined)?.(payload));

const pill = () => screen.getByTestId('floating-pill');
const togglePill = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /Toggle Courier pill/i }));

function drop(target: Element | Window, files: File[]) {
  const event = createEvent.drop(target);
  Object.defineProperty(event, 'dataTransfer', { value: { files, types: ['Files'] } });
  fireEvent(target, event);
  return event;
}

function signIn() {
  localStorage.setItem(TOKEN_STORAGE_KEY, 'tok');
  localStorage.setItem(
    USER_STORAGE_KEY,
    JSON.stringify({ id: 'usr_me', email: 'me@example.com', username: 'me', email_verified: true }),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          connections: [{ id: 'con_1', peer_id: 'usr_ada', peer_username: 'ada', state: 'accepted' }],
          incoming: [],
          outgoing: [],
        }),
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  skipWelcome();
  live.listeners.clear();
  live.initiateTransfer.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sending', () => {
  it('sends a file dropped on a person straight to them', async () => {
    render(<App />);
    drop(screen.getByRole('button', { name: /^jules\.okonkwo, online/ }), [new File(['x'], 'plan.pdf')]);
    expect(await within(pill()).findByText('To jules.okonkwo')).toBeInTheDocument();
    expect(within(pill()).getByRole('progressbar', { name: /plan\.pdf/ })).toBeInTheDocument();
    expect(screen.getByTestId('flight')).toBeInTheDocument();
  });

  it('asks who gets a file dropped anywhere else, and says what it left out', async () => {
    render(<App />);
    const event = drop(window, [new File(['x'], 'one.txt'), new File(['y'], 'two.txt')]);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByText('one.txt')).toBeInTheDocument();
    expect(screen.getByText(/the other one was left out/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('keeps a transfer going when the pill is closed', async () => {
    const user = userEvent.setup();
    render(<App />);
    drop(screen.getByRole('button', { name: /^jules\.okonkwo, online/ }), [new File(['x'], 'plan.pdf')]);
    await within(pill()).findByText('To jules.okonkwo');
    await togglePill(user);
    expect(pill()).toHaveAttribute('data-open', 'false');
    expect(await within(pill()).findByText(/^\d+%$/)).toBeInTheDocument();
    await togglePill(user);
    expect(await within(pill()).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('signed in', () => {
  it('never shows preview people or files', () => {
    signIn();
    render(<App />);
    expect(screen.queryByText('studio-stills.zip')).not.toBeInTheDocument();
    expect(screen.queryByText('maya.chen')).not.toBeInTheDocument();
  });

  it('says so when a send fails, instead of pretending', async () => {
    signIn();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    live.initiateTransfer.mockRejectedValue(new Error('Signaling is offline'));
    render(<App />);
    drop(await screen.findByRole('button', { name: /^ada, offline/ }), [new File(['x'], 'plan.pdf')]);
    expect(await within(pill()).findByText('Not sent')).toBeInTheDocument();
    expect(within(pill()).getByText('Signaling is offline')).toBeInTheDocument();
    expect(live.initiateTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ toUserId: 'usr_ada', file: expect.objectContaining({ name: 'plan.pdf' }) }),
    );
  });

  it('saves the bytes of a received file', async () => {
    signIn();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:courier');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    render(<App />);
    await waitFor(() => expect(live.listeners.has('complete')).toBe(true));

    emit('complete', { transferId: 't1', fileName: 'sent.pdf', fileSize: 3, mimeType: '' });
    expect(click).not.toHaveBeenCalled();

    emit('complete', {
      transferId: 't2',
      fileName: 'photo.png',
      fileSize: 3,
      mimeType: 'image/png',
      data: new Uint8Array([1, 2, 3]),
    });
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('photo.png');
    expect(createObjectURL.mock.calls[0][0].size).toBe(3);
  });
});

describe('preferences', () => {
  it('remembers the chosen theme', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByRole('radio', { name: 'Day' }));
    expect(document.documentElement).not.toHaveClass('theme-dark');
    unmount();
    render(<App />);
    expect(document.documentElement).not.toHaveClass('theme-dark');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('radio', { name: 'Day' })).toBeChecked();
  });
});
