import { describe, it, expect } from 'vitest';
import {
  detectBrowserPlatform,
  getAppInfo,
  getHostPlatform,
  getShellWindow,
  isTauriRuntime,
  platformDeviceLabel,
} from '../lib/platform';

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

  it('falls back to a desktop platform label in the browser', async () => {
    const platform = await getHostPlatform();
    expect(['macos', 'windows', 'linux', 'android', 'browser']).toContain(platform);
    expect(platformDeviceLabel('windows')).toBe('This PC');
    expect(platformDeviceLabel('linux')).toBe('This Linux device');
    expect(platformDeviceLabel('android')).toBe('This phone');
    expect(detectBrowserPlatform()).toBeTruthy();
  });

  it('identifies Android user agents before Linux', () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
      configurable: true,
    });
    try {
      expect(detectBrowserPlatform()).toBe('android');
    } finally {
      if (original) Object.defineProperty(navigator, 'userAgent', original);
    }
  });
});
