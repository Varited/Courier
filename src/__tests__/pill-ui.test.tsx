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
  cancelTransfer: vi.fn(),
}));

vi.mock('../lib/transfer/live', () => ({
  createLiveTransferController: () => ({
    controller: {
      on: (event: string, listener: (payload: never) => void) => {
        live.listeners.set(event, listener);
        return () => live.listeners.delete(event);
      },
      initiateTransfer: live.initiateTransfer,
      cancelTransfer: live.cancelTransfer,
      acceptTransfer: vi.fn().mockResolvedValue(undefined),
      getTransfer: () => ({ state: 'pending' }),
    },
    signaling: {
      onMessage: (listener: (payload: never) => void) => {
        live.listeners.set('message', listener);
        return () => undefined;
      },
    },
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
  live.cancelTransfer.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SENT = {
  transferId: 't1',
  fileName: 'plan.pdf',
  fileSize: 1000,
  state: 'pending',
  route: 'direct',
  bytesTransferred: 0,
};

describe('sending', () => {
  beforeEach(() => {
    signIn();
    live.initiateTransfer.mockResolvedValue(SENT);
  });

  it('sends a file dropped on a person straight to them', async () => {
    render(<App />);
    drop(await screen.findByRole('button', { name: /^ada, / }), [new File(['x'], 'plan.pdf')]);
    expect(await within(pill()).findByText('To ada')).toBeInTheDocument();
    expect(within(pill()).getByRole('progressbar', { name: /plan\.pdf/ })).toBeInTheDocument();
    expect(screen.getByTestId('flight')).toBeInTheDocument();
  });

  it('shows the exact transfer failure in Transfers', async () => {
    const user = userEvent.setup();
    render(<App />);
    drop(await screen.findByRole('button', { name: /^ada, / }), [new File(['x'], 'plan.pdf')]);
    await within(pill()).findByText('To ada');
    emit('state', {
      transferId: 't1',
      previousState: 'pending',
      state: 'failed',
      error: 'B2 upload was rejected (HTTP 403: SignatureDoesNotMatch).',
    });
    await user.click(screen.getByRole('button', { name: 'Transfers' }));
    expect(screen.getAllByRole('alert').find((element) => element.tagName === 'P')).toHaveTextContent(
      'B2 upload was rejected (HTTP 403: SignatureDoesNotMatch).',
    );
  });

  it('stages multiple dropped files as a batch ready to rename, zip, or send', async () => {
    render(<App />);
    const event = drop(window, [new File(['x'], 'one.txt'), new File(['y'], 'two.txt')]);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByDisplayValue('one.txt')).toBeInTheDocument();
    expect(screen.getByDisplayValue('two.txt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zip batch' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send 2 files' })).toBeDisabled();
  });

  it('keeps a transfer going when the pill is closed', async () => {
    const user = userEvent.setup();
    render(<App />);
    drop(await screen.findByRole('button', { name: /^ada, / }), [new File(['x'], 'plan.pdf')]);
    await within(pill()).findByText('To ada');
    await togglePill(user);
    expect(pill()).toHaveAttribute('data-open', 'false');
    expect(await within(pill()).findByText(/^\d+%$/)).toBeInTheDocument();
    expect(live.cancelTransfer).not.toHaveBeenCalled();
    await togglePill(user);
    expect(await within(pill()).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('standing the pill up', () => {
  it('turns with a right click or its button, and remembers', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    expect(pill()).toHaveAttribute('data-upright', 'false');
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: /Toggle Courier pill/ }) });
    expect(pill()).toHaveAttribute('data-upright', 'true');
    unmount();
    render(<App />);
    expect(pill()).toHaveAttribute('data-upright', 'true');

    await togglePill(user);
    // What it opens into is read, so that is never on its side.
    expect(pill()).toHaveAttribute('data-upright', 'false');
    await user.click(await within(pill()).findByRole('button', { name: 'Lay the pill flat' }));
    expect(pill()).toHaveAttribute('data-open', 'false');
    expect(pill()).toHaveAttribute('data-upright', 'false');
  });
});

describe('signed in', () => {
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

describe('verdicts', () => {
  const arrive = () => emit('incoming', { transferId: 'in1', fromUser: 'usr_ada', fileName: 'gift.zip', fileSize: 10, route: 'direct' });

  it('turns the pill red with the reason when a transfer breaks off, and green when one arrives', async () => {
    signIn();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('button', { name: /^ada, / });
    arrive();
    await user.click(await within(pill()).findByRole('button', { name: 'Accept' }));
    expect(pill()).not.toHaveAttribute('data-verdict');
    emit('state', { transferId: 'in1', state: 'failed', error: 'The connection dropped.' });
    expect(pill()).toHaveAttribute('data-verdict', 'bad');
    expect(within(pill()).getByRole('alert')).toHaveTextContent('Transfer stopped');

    arrive();
    await user.click(await within(pill()).findByRole('button', { name: 'Accept' }));
    emit('state', { transferId: 'in1', state: 'completed' });
    expect(pill()).toHaveAttribute('data-verdict', 'good');
  });
});

describe('routes', () => {
  /** Ada is sent a file, and `events` is what the controller then says. */
  async function sendToAda() {
    signIn();
    live.initiateTransfer.mockResolvedValue(SENT);
    render(<App />);
    drop(await screen.findByRole('button', { name: /^ada, / }), [new File(['x'], 'plan.pdf')]);
    await within(pill()).findByText('Waiting for ada to accept');
  }
  const state = (next: string, more = {}) => emit('state', { transferId: 't1', state: next, phase: 'open', ...more });
  const progress = (bytesTransferred: number) => emit('progress', { transferId: 't1', bytesTransferred, speedBps: 10, etaSeconds: 5 });
  const openTransfers = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: /^Transfers/ }));

  it('shows a transfer moving over to the relay', async () => {
    await sendToAda();
    expect(within(pill()).queryByText('Direct')).toBeNull();
    state('accepted');
    emit('route', { transferId: 't1', route: 'relay' });
    expect(within(pill()).getByText(/Trying the relay/)).toBeInTheDocument();
    state('transferring');
    progress(100);
    expect(within(pill()).getByText('Relay')).toBeInTheDocument();
  });

  it('shows a file on hold, and lets it be taken back', async () => {
    const user = userEvent.setup();
    await sendToAda();
    emit('route', { transferId: 't1', route: 'offline' });
    expect(within(pill()).getByText(/Sealing it/)).toBeInTheDocument();
    progress(500);
    expect(within(pill()).getByText('Offline')).toBeInTheDocument();
    emit('stored', { transferId: 't1', expiresAtMs: new Date(2027, 0, 5).getTime() });
    expect(pill()).toHaveAttribute('data-verdict', 'good');
    expect(within(pill()).getByText(/ada gets it when they are back/)).toBeInTheDocument();
    expect(within(pill()).queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText('DELIVERED')).toBeNull();

    await openTransfers(user);
    expect(screen.getByRole('heading', { name: 'On hold for them' })).toBeInTheDocument();
    expect(screen.getByText(/Waits for ada until/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take back plan.pdf' }));
    expect(live.cancelTransfer).toHaveBeenCalledWith('t1');
    expect(screen.queryByRole('heading', { name: 'On hold for them' })).toBeNull();
  });

  it('does not push aside what is being done when an old file arrives', async () => {
    await sendToAda();
    emit('route', { transferId: 't1', route: 'offline' });
    emit('stored', { transferId: 't1', expiresAtMs: Date.now() + 1e8 });
    drop(window, [new File(['x'], 'next.txt')]);
    expect(await within(pill()).findByDisplayValue('next.txt')).toBeInTheDocument();
    state('accepted');
    state('completed');
    expect(within(pill()).getByDisplayValue('next.txt')).toBeInTheDocument();
  });

  it('says they are offline, not that they refused', async () => {
    await sendToAda();
    state('declined', { reason: 'offline' });
    expect(await within(pill()).findByText('They are offline')).toBeInTheDocument();
    expect(screen.queryByText(/chose not to/)).toBeNull();
  });

  it('says so when nobody picked it up in time', async () => {
    await sendToAda();
    emit('stored', { transferId: 't1', expiresAtMs: Date.now() });
    state('expired');
    expect(await within(pill()).findByText(/did not take plan\.pdf within 7 days/)).toBeInTheDocument();
  });

  const arrive = (route: string) =>
    emit('incoming', { transferId: 'in1', fromUser: 'usr_ada', fileName: 'gift.zip', fileSize: 10, route });

  it('knows names and who is online even when that arrives before the contact list', async () => {
    signIn();
    render(<App />);
    emit('message', { event: 'presence:update', data: { user_id: 'usr_ada', online: true } });
    arrive('offline');
    expect(await within(pill()).findByText('ada left you this')).toBeInTheDocument();
    expect(screen.queryByText(/usr_ada/)).toBeNull();
    expect(screen.getByRole('button', { name: /^ada, online/ })).toBeInTheDocument();
  });

  it('announces what was left while away, and puts it back if the download breaks off', async () => {
    signIn();
    render(<App />);
    await screen.findByRole('button', { name: /^ada, / });
    arrive('offline');
    const user = userEvent.setup();
    expect(await within(pill()).findByText('ada left you this')).toBeInTheDocument();
    await user.click(within(pill()).getByRole('button', { name: 'Accept' }));
    emit('state', { transferId: 'in1', state: 'failed', error: 'The download broke off.' });
    emit('error', { transferId: 'in1', code: 'x', message: 'The download broke off.', recoverable: true });
    await user.click(screen.getByRole('button', { name: /^Inbox/ }));
    expect(screen.getByText(/left while you were away/)).toBeInTheDocument();
  });

  it.each([
    ['answered in another window', () => emit('answered', { transferId: 'in1' })],
    ['taken back by the sender', () => emit('state', { transferId: 'in1', state: 'cancelled' })],
  ])('stops asking once it was %s', async (_how, event) => {
    signIn();
    render(<App />);
    await screen.findByRole('button', { name: /^ada, / });
    arrive('direct');
    expect(await within(pill()).findByText('gift.zip')).toBeInTheDocument();
    event();
    expect(pill()).toHaveAttribute('data-open', 'false');
  });
});
