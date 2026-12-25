import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';

vi.mock('../lib/transfer/live', () => ({ createLiveTransferController: () => null }));

const screens = () => within(screen.getByRole('navigation')).getAllByRole('button').map((button) => button.textContent);

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline'))));
afterEach(() => void vi.unstubAllGlobals());

describe('signed out', () => {
  it('shows a way in, and no people or files', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Sign in to Courier' })).toBeInTheDocument();
    expect(screens()).toEqual(['Sign in', 'Settings']);
    expect(screen.queryByTestId('flight-map')).toBeNull();
    expect(screen.queryByText(/maya|jules|noor|rio\.|studio-stills|moodboard|preview/i)).toBeNull();
  });

  it('has a pill that only asks to sign in', async () => {
    const user = userEvent.setup();
    render(<App />);
    const pill = screen.getByTestId('floating-pill');
    await user.click(within(pill).getByRole('button', { name: 'Toggle Courier pill' }));
    expect(within(pill).getByText(/Sign in to send files/)).toBeInTheDocument();
    expect(within(pill).queryByRole('button', { name: /Choose file|Sample|Failure/ })).toBeNull();
  });

  it('asks the same of someone who drops a file', async () => {
    render(<App />);
    const event = createEvent.drop(window);
    Object.defineProperty(event, 'dataTransfer', { value: { files: [new File(['x'], 'plan.pdf')], types: ['Files'] } });
    fireEvent(window, event);
    expect(await screen.findByText(/Sign in to send files/)).toBeInTheDocument();
    expect(screen.queryByText('plan.pdf')).toBeNull();
  });

  it('still opens Settings', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('radio', { name: 'Day' })).toBeInTheDocument();
  });
});

describe('signed in', () => {
  it('opens every screen, all empty until there is something real', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok');
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 'u', email: 'a@b.c', username: 'ada' }));
    const user = userEvent.setup();
    render(<App />);
    expect(screens()).toEqual(['Home', 'Connections', 'Inbox', 'Transfers', 'Settings']);
    expect(screen.getByRole('heading', { name: 'Add someone to send to.' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connections' }));
    expect(screen.getByText('Find by exact username')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Transfers' }));
    expect(screen.getByText(/Nothing sent or received yet/)).toBeInTheDocument();
  });
});
