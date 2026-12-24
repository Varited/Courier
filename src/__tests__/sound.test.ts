import { describe, expect, it } from 'vitest';
import { isSoundEnabled, playSound, setSoundEnabled } from '../lib/sound';

describe('sound effects', () => {
  it('can be turned off and does not throw without an audio device', () => {
    setSoundEnabled(false);
    expect(isSoundEnabled()).toBe(false);
    expect(() => playSound('click')).not.toThrow();
    setSoundEnabled(true);
    expect(isSoundEnabled()).toBe(true);
    expect(() => playSound('open')).not.toThrow();
  });
});
