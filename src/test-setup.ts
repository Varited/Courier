import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { PREFS_STORAGE_KEY } from './lib/prefs';

/** Puts a test past the first-run welcome, which covers everything else. */
export function skipWelcome(): void {
  localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ onboarded: true }));
}

beforeEach(skipWelcome);

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: query.includes('dark'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
});
