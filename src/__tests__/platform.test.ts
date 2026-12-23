import { describe, it, expect } from 'vitest';
import { getAppInfo, isTauriRuntime } from '../lib/platform';

describe('platform helper (browser fallback)', () => {
  it('detects non-Tauri browser runtime in test/web env', () => {
    expect(isTauriRuntime()).toBe(false);
  });

  it('returns fallback app info without throwing', async () => {
    const info = await getAppInfo();
    expect(info.name).toBe('Courier');
    expect(info.version).toBeTruthy();
  });
});
