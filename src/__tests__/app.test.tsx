import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';

describe('Courier App scaffold', () => {
  it('renders Courier brand and main navigation screens', () => {
    render(<App />);
    expect(screen.getAllByText('Courier').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Home/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connections/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Inbox/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Transfers/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Settings/i })).toBeInTheDocument();
  });

  it('renders the Floating Pill preview state', () => {
    render(<App />);
    expect(screen.getByTestId('floating-pill')).toBeInTheDocument();
  });

  it('expands the pill and can stage a sample file', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Toggle Courier pill/i }));
    expect(screen.getByRole('button', { name: /Sample file/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Sample file/i }));
    expect(await screen.findByText('harbor-notes.pdf')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send/i })).toBeDisabled();
  });

  it('switches to the Connections screen', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Connections/i }));
    expect(await screen.findByText('Find by exact username')).toBeInTheDocument();
  });

  it('opens on the dark theme', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Settings/i }));
    const dark = await screen.findByRole('button', { name: /^Dark$/i });
    expect(dark.className).toContain('bg-[var(--brass)]');
    expect(document.documentElement.classList.contains('theme-light')).toBe(false);
  });

  it('lets sound effects be turned off in Settings', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Settings/i }));
    const toggle = await screen.findByRole('checkbox', { name: /Sound effects/i });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });
});
