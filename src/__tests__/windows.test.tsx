import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { loadPreferences } from '../lib/prefs';
import { skipWelcome } from '../test-setup';

vi.mock('../lib/sound', () => ({
  play: vi.fn(),
  wakeSound: vi.fn(async () => true),
  setSoundEnabled: vi.fn(),
  WELCOME_CHORD_AT: 0.02,
}));

/** Everything the page asked of the shell, in order. */
let asked: string[] = [];
let launchesAtLogin: boolean | null = null;
let pillStyle = 'floating';

function open(label: 'pill' | 'main' | 'welcome', os = 'windows') {
  mockWindows(label, ...['pill', 'main', 'welcome'].filter((other) => other !== label));
  mockIPC(
    (command) => {
      asked.push(command);
      if (command === 'get_platform') return os;
      if (command === 'get_launch_at_login') return launchesAtLogin;
      if (command === 'pill_spot') return { x: 500, y: 30 };
      if (command === 'plugin:window|is_visible' || command === 'plugin:window|is_maximized') return false;
      if (command !== 'get_shell_info') return null;
      return {
        os,
        material: 'none',
        seeThrough: true,
        pill: { style: pillStyle, notchWidth: 0, notchHeight: 0, dockHeight: 48, anchor: 'top', side: 'center' },
      };
    },
    { shouldMockEvents: true },
  );
  render(<App />);
}

beforeEach(() => {
  localStorage.clear();
  asked = [];
  launchesAtLogin = null;
  pillStyle = 'floating';
});
afterEach(async () => {
  cleanup();
  // Let the listeners say goodbye before the shell goes.
  await new Promise((resolve) => setTimeout(resolve, 20));
  clearMocks();
});

describe('the desktop windows on a first run', () => {
  it('the pill opens the welcome, and stays out of sight itself', async () => {
    open('pill');
    await waitFor(() => expect(asked).toContain('open_welcome'));
    expect(screen.queryByTestId('floating-pill')).not.toBeInTheDocument();
    // Asking this of a window that was never shown crashes the app on Linux.
    await waitFor(() => expect(asked).toContain('plugin:window|set_ignore_cursor_events'));
    expect(asked.indexOf('plugin:window|show')).toBeGreaterThan(-1);
    expect(asked.indexOf('plugin:window|show')).toBeLessThan(asked.indexOf('plugin:window|set_ignore_cursor_events'));
  });

  it('closing the welcome half-way counts as having seen it', async () => {
    open('pill');
    await waitFor(() => expect(asked).toContain('open_welcome'));
    await act(() => emit('welcome:closed'));
    expect(await screen.findByTestId('floating-pill')).toBeInTheDocument();
    expect(loadPreferences().onboarded).toBe(true);
  });

  it('the main window never shows the welcome', async () => {
    open('main');
    expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Welcome to Courier' })).not.toBeInTheDocument();
    expect(asked).not.toContain('open_welcome');
  });

  it('the welcome window hands over to the pill, then closes itself', async () => {
    const user = userEvent.setup();
    open('welcome');
    await user.click(await screen.findByRole('button', { name: 'Skip the tour' }));
    await waitFor(() => expect(loadPreferences().onboarded).toBe(true), { timeout: 3000 });
    expect(asked).toContain('pill_spot');
    await waitFor(() => expect(asked).toContain('close_welcome'), { timeout: 3000 });
  });
});

describe('a window without a frame', () => {
  it('draws its own buttons on Windows and Linux', async () => {
    const user = userEvent.setup();
    open('main');
    await user.click(await screen.findByRole('button', { name: 'Minimize' }));
    await user.click(screen.getByRole('button', { name: 'Maximize' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(asked).toContain('plugin:window|close'));
    expect(asked).toContain('plugin:window|minimize');
    expect(asked).toContain('plugin:window|toggle_maximize');
  });

  it('leaves the traffic lights to macOS', async () => {
    open('main', 'macos');
    await screen.findByRole('button', { name: 'Settings' });
    expect(screen.queryByRole('button', { name: 'Minimize' })).not.toBeInTheDocument();
  });
});

describe('a pill on the taskbar', () => {
  it('comes off it to stand up, because there is no room on it', async () => {
    skipWelcome();
    pillStyle = 'taskbar';
    const user = userEvent.setup();
    open('pill');
    await user.click(await screen.findByRole('button', { name: /Toggle Courier pill/ }));
    await user.click(await screen.findByRole('button', { name: 'Stand the pill up' }));
    expect(asked).toContain('lift_pill');
    expect(loadPreferences().uprightPill).toBe(true);
  });

  it('opens the main window to sign in', async () => {
    skipWelcome();
    const user = userEvent.setup();
    open('pill');
    await user.click(await screen.findByRole('button', { name: /Toggle Courier pill/ }));
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(asked).toContain('toggle_main_window');
  });
});

describe('opening at login', () => {
  // The first run turns this on by itself, so Settings has to own up to it.
  it('says that Courier starts when you log in, and when it does not', async () => {
    const user = userEvent.setup();
    launchesAtLogin = true;
    open('main');
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByText('Courier starts when you log in')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Open at login' }));
    expect(asked).toContain('set_launch_at_login');
    expect(screen.queryByText('Courier starts when you log in')).not.toBeInTheDocument();
  });
});
