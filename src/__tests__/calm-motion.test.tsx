import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import App from '../App';

// On its own, because Motion asks the system for this once and remembers it.
it('still opens the pill step by step where the system asks for less motion', async () => {
  const ask = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...ask(query),
    matches: query.includes('prefers-reduced-motion'),
  }));
  render(<App />);
  const pill = screen.getByTestId('floating-pill');
  const widths = new Set<string>();
  act(() => screen.getByRole('button', { name: /Toggle Courier pill/ }).click());
  for (const start = Date.now(); Date.now() - start < 600; ) {
    widths.add(pill.style.width);
    await act(() => new Promise((resolve) => setTimeout(resolve, 16)));
  }
  expect(widths.size).toBeGreaterThan(4);
  expect(pill.style.width).toBe('384px');
});
