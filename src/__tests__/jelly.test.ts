import { describe, expect, it } from 'vitest';
import { Jelly } from '../lib/jelly';
import { swoop } from '../lib/swoop';

const run = (jelly: Jelly, seconds: number, fps = 60) => {
  for (let i = 0; i < seconds * fps; i += 1) jelly.advance(1 / fps);
};

describe('the jelly window', () => {
  it('overshoots as it grows, then rests at exactly the size it was given', () => {
    const jelly = new Jelly(130, 90);
    jelly.resize(1080, 740);
    let widest = 0;
    for (let i = 0; i < 60; i += 1) {
      jelly.advance(1 / 60);
      widest = Math.max(widest, jelly.halfWidth.value * 2);
    }
    expect(widest).toBeGreaterThan(1100);
    run(jelly, 4);
    expect(jelly.settled).toBe(true);
    expect(jelly.halfWidth.value * 2).toBeCloseTo(1080, 0);
    expect(jelly.halfHeight.value * 2).toBeCloseTo(740, 0);
    expect(jelly.radius).toBeCloseTo(24, 0);
  });

  it('moves the same at any frame rate', () => {
    const [slow, fast] = [new Jelly(100, 100), new Jelly(100, 100)];
    for (const jelly of [slow, fast]) {
      jelly.resize(600, 400);
      jelly.poke(1, 300);
    }
    run(slow, 0.5, 30);
    run(fast, 0.5, 144);
    expect(slow.halfWidth.value).toBeCloseTo(fast.halfWidth.value, -1);
  });

  it('rings when poked, and calms down', () => {
    const jelly = new Jelly(400, 300);
    jelly.poke(0, 400);
    run(jelly, 0.1);
    expect(Math.abs(jelly.waves[0][0].value)).toBeGreaterThan(3);
    run(jelly, 6);
    expect(jelly.settled).toBe(true);
  });

  it('keeps ripples small on a small shape', () => {
    const jelly = new Jelly(164, 44);
    jelly.poke(0, 4000);
    run(jelly, 0.1);
    expect(Math.hypot(...jelly.bulges())).toBeLessThanOrEqual(22 * 0.3 + 0.01);
  });

  it('never turns inside out, even squeezed to nothing', () => {
    const jelly = new Jelly(1000, 700);
    jelly.resize(10, 4, 1);
    for (let i = 0; i < 200; i += 1) {
      jelly.advance(1 / 60);
      expect(jelly.halfWidth.value).toBeGreaterThan(0);
      expect(jelly.radius).toBeLessThanOrEqual(jelly.halfHeight.value + 0.001);
    }
  });
});

describe('the way in', () => {
  it('starts out of sight, goes once round, and ends where it was told', () => {
    for (const [w, h] of [[1920, 1040], [1280, 700], [390, 780]]) {
      const at = swoop(w, h, { x: w / 2, y: h * 0.46 });
      expect(at(0).x).toBeLessThan(-60);
      expect(at(1).x).toBeCloseTo(w / 2, 3);
      expect(at(1).y).toBeCloseTo(h * 0.46, 3);
      expect(Math.round(at(1).angle / 360)).toBe(-1);
    }
  });

  it('flies smoothly: no jumps in place or heading', () => {
    const at = swoop(1600, 900, { x: 800, y: 420 });
    for (let i = 1; i <= 200; i += 1) {
      const [a, b] = [at((i - 1) / 200), at(i / 200)];
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(25);
      expect(Math.abs(b.angle - a.angle)).toBeLessThan(12);
    }
  });
});
