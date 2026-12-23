import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';

describe('Courier App scaffold', () => {
  it('renders Courier brand and main navigation screens', () => {
    render(<App />);
    expect(screen.getByText('Courier')).toBeInTheDocument();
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
});
