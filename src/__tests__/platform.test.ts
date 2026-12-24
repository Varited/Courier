import { describe, it, expect } from 'vitest';
import { getAppInfo, getShellWindow, isTauriRuntime } from '../lib/platform';

describe('platform helper (browser fallback)', () => {
  it('detects non-Tauri browser runtime in test/web env', () => {
    expect(isTauriRuntime()).toBe(false);
  });

  it('returns fallback app info without throwing', async () => {
    const info = await getAppInfo();
    expect(info.name).toBe('Courier');
    expect(info.version).toBeTruthy();
  });

  it('treats the test environment as the browser shell', async () => {
    await expect(getShellWindow()).resolves.toBe('browser');
  });
});
