import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { skipWelcome } from '../test-setup';
import App from '../App';

const fetchMock = vi.fn();
const NOTE = /server may be waking up/i;

beforeEach(() => {
  localStorage.clear();
  skipWelcome();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('wakes the server as soon as there is a form to fill in', () => {
  fetchMock.mockRejectedValue(new Error('asleep'));
  render(<App />);
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([expect.stringMatching(/\/health$/)]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('says why signing in takes long, and stops once there is an answer', async () => {
  let answer!: (response: unknown) => void;
  fetchMock.mockImplementation((url: string) =>
    String(url).endsWith('/health') ? Promise.reject(new Error('asleep')) : new Promise((done) => (answer = done)),
  );
  render(<App />);
  vi.useFakeTimers();
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long enough' } });
  fireEvent.submit(screen.getByLabelText('Password').closest('form')!);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByRole('status')).toHaveTextContent(NOTE);
  await act(async () => {
    answer({ ok: false, status: 401, text: async () => '{"error":"wrong password"}' });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('wrong password');
});
