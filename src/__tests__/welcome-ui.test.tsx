import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';
import { loadPreferences } from '../lib/prefs';

const sound = vi.hoisted(() => ({ play: vi.fn(), wakeSound: vi.fn(), setSoundEnabled: vi.fn(), WELCOME_CHORD_AT: 0.02 }));
vi.mock('../lib/sound', () => sound);

let user: ReturnType<typeof userEvent.setup>;

const played = () => sound.play.mock.calls.map(([name]) => name);

/*
 * Every animation and timer here runs on a clock the tests own, so how long a
 * step takes never depends on how busy the computer is. There is one for the
 * whole file: a new one each time would strand the frame Motion is waiting for.
 */
beforeAll(() => void vi.useFakeTimers());
afterAll(() => void vi.useRealTimers());

beforeEach(() => {
  localStorage.clear();
  sound.play.mockReset();
  sound.wakeSound.mockReset().mockResolvedValue(true);
  // Testing Library only looks for a clock like this under Jest's name.
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
});

afterEach(() => void vi.unstubAllGlobals());

/** Lets this much of the test's own time go by, with everything due in it done. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Longer than the opening, and than any step takes to change to the next. */
const SETTLED = 3000;
/** How long the preview's pretend transfer takes from end to end. */
const DEMO_TRANSFER = 5200;

const press = async (name: string | RegExp, role = 'button') => {
  await user.click(screen.getByRole(role, { name }));
  await pass(SETTLED);
};

async function open() {
  render(<App />);
  await pass(SETTLED);
}

describe('the first run', () => {
  it('plays the opening, then nothing else is on screen but the greeting', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
    expect(played()).toEqual(['welcome']);
    expect(screen.queryByTestId('floating-pill')).not.toBeInTheDocument();
  });

  it('waits behind a sealed letter where sound needs a click', async () => {
    sound.wakeSound.mockResolvedValue(false);
    await open();
    expect(sound.play).not.toHaveBeenCalled();
    await press('Open the letter');
    expect(played()).toEqual(['unseal']);
    expect(screen.getByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
  });

  it('walks through to the app, and never shows itself again', async () => {
    await open();
    await press('Get started');
    await press('Look around first');
    await press('Night', 'radio');
    expect(loadPreferences().theme).toBe('dark');
    await press('Continue');
    await press('Sounds', 'switch');
    expect(loadPreferences().sounds).toBe(false);
    await press('Continue');

    await press(/practice envelope/);
    expect(screen.getByRole('heading', { name: 'Delivered.' })).toBeInTheDocument();
    expect(played()).toContain('success');
    await press('Start using Courier');
    expect(screen.queryByRole('dialog', { name: 'Welcome to Courier' })).not.toBeInTheDocument();
    expect(screen.getByTestId('floating-pill')).toBeInTheDocument();
    expect(loadPreferences().onboarded).toBe(true);
  });

  it('can be skipped, and played again from Settings', async () => {
    await open();
    await press('Skip the tour');
    expect(loadPreferences().onboarded).toBe(true);
    await press('Settings');
    await press('Play again');
    expect(screen.getByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
  });

  it('says so in red, and out loud, when an account is refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        text: async () => JSON.stringify({ error: 'That username is taken' }),
      }),
    );
    await open();
    await press('Get started');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Username'), 'ada');
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    await press('Create account');
    expect(screen.getByRole('alert')).toHaveClass('text-red');
    expect(played()).toContain('failure');
  });

  it('is not shown to someone who is already signed in', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok');
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 'u', email: 'a@b.c', username: 'ada' }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await open();
    expect(screen.getByTestId('floating-pill')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Welcome to Courier' })).not.toBeInTheDocument();
  });
});

describe('how a transfer ends', () => {
  beforeEach(() => localStorage.setItem('courier.prefs', JSON.stringify({ onboarded: true })));

  it('turns the pill red with the reason when a send breaks off', async () => {
    await open();
    await press(/Toggle Courier pill/);
    await user.click(screen.getByRole('button', { name: 'Failure' }));
    const pill = screen.getByTestId('floating-pill');
    expect(pill).not.toHaveAttribute('data-verdict', 'bad');
    await pass(DEMO_TRANSFER);
    expect(pill).toHaveAttribute('data-verdict', 'bad');
    expect(within(pill).getByRole('alert')).toHaveTextContent('Transfer stopped');
    expect(played()).toEqual(['send', 'failure']);
  });

  it('turns it green when a file arrives', async () => {
    await open();
    await user.click(screen.getAllByRole('button', { name: 'Accept' })[0]);
    const pill = screen.getByTestId('floating-pill');
    expect(pill).not.toHaveAttribute('data-verdict', 'good');
    await pass(DEMO_TRANSFER);
    expect(pill).toHaveAttribute('data-verdict', 'good');
    expect(played()).toContain('success');
  });
});
