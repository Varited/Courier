import { describe, expect, it } from 'vitest';
import { pillShape, windowPadding, windowSize, WINDOW_MARGIN } from '../components/pill/geometry';
import { flightPath, homeSpot, pointOn, spotsFor } from '../lib/flight';
import { browserShellInfo } from '../lib/platform';

const NOTCH = { style: 'notch' as const, notchWidth: 185, notchHeight: 32, dockHeight: 0 };
const FLOATING = { style: 'floating' as const, notchWidth: 0, notchHeight: 0, dockHeight: 0 };
const TASKBAR = { style: 'taskbar' as const, notchWidth: 0, notchHeight: 0, dockHeight: 48 };

describe('pill per platform', () => {
  it('gives Macs the notch island, Android the mobile pill, and everyone else the floating pill', () => {
    expect(browserShellInfo('macos', '').pill.style).toBe('notch');
    expect(browserShellInfo('android', '').pill.style).toBe('mobile');
    expect(browserShellInfo('android', '').pill.anchor).toBe('bottom');
    expect(browserShellInfo('windows', '').pill.style).toBe('floating');
    expect(browserShellInfo('linux', '').pill.style).toBe('floating');
  });

  it('previews another shell from the address bar, ignoring unknown ones', () => {
    expect(browserShellInfo('linux', '?pill=glass').pill.style).toBe('glass');
    expect(browserShellInfo('linux', '?pill=banana').pill.style).toBe('floating');
  });

  it('is exactly as tall as the notch at rest, with room on both sides of it', () => {
    const shape = pillShape('idle', NOTCH, 0, false);
    expect(shape.height).toBe(32);
    expect(shape.width).toBeGreaterThan(NOTCH.notchWidth + 80);
  });

  it('keeps its open title clear of the camera, however wide the notch', () => {
    const shape = pillShape('compose', { ...NOTCH, notchWidth: 240 }, 200, false);
    expect((shape.width - 240) / 2).toBeGreaterThanOrEqual(90);
  });

  it('fits its content and widens at rest to show progress', () => {
    expect(pillShape('compose', FLOATING, 210, false).height).toBe(44 + 210);
    expect(pillShape('idle', FLOATING, 210, true).width).toBeGreaterThan(
      pillShape('idle', FLOATING, 210, false).width,
    );
  });

  it('stands on its end where it is free to, and nowhere else', () => {
    const upright = pillShape('idle', FLOATING, 0, false, true);
    expect(upright.height).toBeGreaterThan(upright.width);
    // The shell takes a window this thin for a resting pill, whichever way it stands.
    expect(windowSize(upright, FLOATING).width).toBeLessThanOrEqual(100);
    expect(pillShape('idle', TASKBAR, 0, false, true)).toEqual(pillShape('idle', TASKBAR, 0, false));
    expect(pillShape('idle', NOTCH, 0, false, true)).toEqual(pillShape('idle', NOTCH, 0, false));
    expect(pillShape('expanded', FLOATING, 90, false, true)).toEqual(pillShape('expanded', FLOATING, 90, false));
  });

  it('touches the top of the screen only in a notch', () => {
    const shape = { width: 200, height: 40, radius: 20, bar: 40 };
    expect(windowSize(shape, NOTCH).height).toBe(40 + WINDOW_MARGIN);
    expect(windowSize(shape, FLOATING).height).toBe(40 + WINDOW_MARGIN * 2);
  });
});

describe('pill on a taskbar', () => {
  it('fits inside the taskbar at rest, and its window covers nothing above it', () => {
    for (const dockHeight of [30, 40, 48, 60]) {
      const shape = pillShape('idle', { ...TASKBAR, dockHeight }, 200, true);
      expect(shape.height).toBeLessThan(dockHeight);
      expect(windowSize(shape, { style: 'taskbar', dockHeight }).height).toBe(dockHeight);
    }
  });

  it('keeps the same gap below it when it opens', () => {
    const open = pillShape('compose', TASKBAR, 210, false);
    const { height } = windowSize(open, TASKBAR);
    const below = windowPadding({ ...TASKBAR, anchor: 'bottom' }).paddingBlock as number;
    expect(below).toBe((48 - open.bar) / 2);
    expect(height).toBeGreaterThan(open.height + below);
  });

  it('opens upwards in the preview', () => {
    expect(browserShellInfo('windows', '?pill=taskbar').pill).toMatchObject({ anchor: 'bottom', dockHeight: 48 });
  });
});

describe('flight path', () => {
  it('starts at the sender, ends at the receiver, and climbs between', () => {
    const path = flightPath({ x: 100, y: 300 }, { x: 600, y: 200 });
    expect(pointOn(path, 0)).toMatchObject({ x: 100, y: 300 });
    expect(pointOn(path, 1)).toMatchObject({ x: 600, y: 200 });
    expect(pointOn(path, 0.5).y).toBeLessThan(250);
    expect(pointOn(path, 0.05).angle).toBeLessThan(0);
  });

  it.each([
    [360, 430],
    [900, 420],
  ])('keeps people apart and on stage at %ix%i', (width, height) => {
    const points = [homeSpot(width, height), ...spotsFor(width).map((s) => ({ x: s.x * width, y: s.y * height }))];
    points.forEach((a, i) => {
      expect(a.x).toBeGreaterThan(50);
      expect(a.x).toBeLessThan(width - 50);
      points.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(84));
    });
  });
});
