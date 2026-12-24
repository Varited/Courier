import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type SyncEvent = { payload: { from: string } };
const native = vi.hoisted(() => ({ handler: null as ((event: SyncEvent) => void) | null }));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, handler: (event: SyncEvent) => void) => {
    native.handler = handler;
    return () => {
      native.handler = null;
    };
  },
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'pill' }) }));

import { listenSync } from '../lib/platform';

describe('keeping the two windows in step', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('looks again once stored values land, which can be after the nudge', async () => {
    const onSync = vi.fn();
    const stop = await listenSync(onSync);
    native.handler?.({ payload: { from: 'pill' } });
    expect(onSync).not.toHaveBeenCalled();
    native.handler?.({ payload: { from: 'main' } });
    expect(onSync).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage'));
    expect(onSync).toHaveBeenCalledTimes(2);

    stop();
    window.dispatchEvent(new StorageEvent('storage'));
    expect(native.handler).toBeNull();
    expect(onSync).toHaveBeenCalledTimes(2);
  });
});
