import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';
import { loadPreferences } from '../lib/prefs';

const sound = vi.hoisted(() => ({ play: vi.fn(), wakeSound: vi.fn(), setSoundEnabled: vi.fn(), WELCOME_CHORD_AT: 0.02 }));
vi.mock('../lib/sound', () => sound);

const played = () => sound.play.mock.calls.map(([name]) => name);

beforeEach(() => {
  localStorage.clear();
  sound.play.mockReset();
  sound.wakeSound.mockReset().mockResolvedValue(true);
});

afterEach(() => vi.unstubAllGlobals());

async function start() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Get started' }));
  return user;
}

describe('the first run', () => {
  it('plays the opening, then nothing else is on screen but the greeting', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
    expect(played()).toEqual(['welcome']);
    expect(screen.queryByTestId('floating-pill')).not.toBeInTheDocument();
  });

  it('waits behind a sealed letter where sound needs a click', async () => {
    sound.wakeSound.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<App />);
    const letter = await screen.findByRole('button', { name: 'Open the letter' });
    expect(sound.play).not.toHaveBeenCalled();
    await user.click(letter);
    expect(played()).toEqual(['unseal']);
    expect(await screen.findByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
  });

  it('walks through to the app, and never shows itself again', async () => {
    const user = await start();
    await user.click(await screen.findByRole('button', { name: 'Look around first' }));
    await user.click(await screen.findByRole('radio', { name: 'Night' }));
    expect(loadPreferences().theme).toBe('dark');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('switch', { name: 'Sounds' }));
    expect(loadPreferences().sounds).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await user.click(await screen.findByRole('button', { name: /practice envelope/ }));
    expect(await screen.findByRole('heading', { name: 'Delivered.' })).toBeInTheDocument();
    await waitFor(() => expect(played()).toContain('success'));
    await user.click(screen.getByRole('button', { name: 'Start using Courier' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Welcome to Courier' })).not.toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.getByTestId('floating-pill')).toBeInTheDocument();
    expect(loadPreferences().onboarded).toBe(true);
  });

  it('can be skipped, and played again from Settings', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Skip the tour' }));
    await waitFor(() => expect(loadPreferences().onboarded).toBe(true), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: 'Play again' }));
    expect(await screen.findByRole('heading', { name: 'Meet your courier.' })).toBeInTheDocument();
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
    const user = await start();
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Username'), 'ada');
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveClass('text-red');
    expect(played()).toContain('failure');
  });

  it('is not shown to someone who is already signed in', () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok');
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 'u', email: 'a@b.c', username: 'ada' }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    render(<App />);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Courier' })).not.toBeInTheDocument();
  });
});

describe('how a transfer ends', () => {
  beforeEach(() => localStorage.setItem('courier.prefs', JSON.stringify({ onboarded: true })));

  it('turns the pill red with the reason when a send breaks off', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Toggle Courier pill/ }));
    await user.click(screen.getByRole('button', { name: 'Failure' }));
    const pill = screen.getByTestId('floating-pill');
    await waitFor(() => expect(pill).toHaveAttribute('data-verdict', 'bad'), { timeout: 4500 });
    expect(within(pill).getByRole('alert')).toHaveTextContent('Transfer stopped');
    expect(played()).toEqual(['send', 'failure']);
  }, 8000);

  it('turns it green when a file arrives', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getAllByRole('button', { name: 'Accept' })[0]);
    const pill = screen.getByTestId('floating-pill');
    await waitFor(() => expect(pill).toHaveAttribute('data-verdict', 'good'), { timeout: 7000 });
    expect(played()).toContain('success');
    act(() => undefined);
  }, 9000);
});
