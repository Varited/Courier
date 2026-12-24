/**
 * The welcome window's edge, as a drop of something with surface tension: a
 * rounded rectangle whose size is on springs, plus the ripples that can run
 * round it. Ripples are kept as waves (two bumps, three bumps, ...), each its
 * own spring and the tighter ones faster, which is how a real drop rings.
 */

export interface Spring {
  value: number;
  velocity: number;
  target: number;
  /** Radians per second. */
  rate: number;
  /** 1 settles without overshoot, less rings. */
  damping: number;
}

export const WAVES = [2, 3, 4, 5, 6] as const;
const STEP = 1 / 240;

const spring = (value: number, rate: number, damping: number): Spring => ({
  value,
  velocity: 0,
  target: value,
  rate,
  damping,
});

function advance(s: Spring, dt: number): void {
  s.velocity += (s.rate * s.rate * (s.target - s.value) - 2 * s.damping * s.rate * s.velocity) * dt;
  s.value += s.velocity * dt;
}

const still = (s: Spring, near: number) => Math.abs(s.value - s.target) < near && Math.abs(s.velocity) < near * 8;

export class Jelly {
  /** Half the width and half the height, in CSS pixels. */
  readonly halfWidth: Spring;
  readonly halfHeight: Spring;
  /** 1 is as round as it gets, 0 is `corner`. */
  readonly round = spring(1, 7, 1);
  readonly x = spring(0, 17, 0.34);
  readonly y = spring(0, 17, 0.34);
  /** Cosine and sine part of each wave, in pixels of bulge. */
  readonly waves = WAVES.map((k) => [spring(0, 6.5 * Math.sqrt(k), 0.13), spring(0, 6.5 * Math.sqrt(k), 0.13)] as const);
  private owed = 0;

  constructor(
    width: number,
    height: number,
    private readonly corner = 24,
  ) {
    // Height lags width, so growing goes wide first and then fills.
    this.halfWidth = spring(width / 2, 9.5, 0.52);
    this.halfHeight = spring(height / 2, 8, 0.5);
  }

  private get springs(): Spring[] {
    return [this.halfWidth, this.halfHeight, this.round, this.x, this.y, ...this.waves.flat()];
  }

  resize(width: number, height: number, round = 0): void {
    this.halfWidth.target = width / 2;
    this.halfHeight.target = height / 2;
    this.round.target = round;
  }

  /** How the size springs: `damping` 1 for a clean shrink, less for a bounce. */
  tune(rate: number, damping: number): void {
    this.halfWidth.rate = rate;
    this.halfHeight.rate = rate * 0.88;
    this.halfWidth.damping = damping;
    this.halfHeight.damping = damping;
    this.round.rate = rate;
  }

  /** A shove at one point of the edge, in radians with y up. */
  poke(angle: number, strength: number): void {
    WAVES.forEach((k, i) => {
      this.waves[i][0].velocity += (strength * Math.cos(k * angle)) / k;
      this.waves[i][1].velocity += (strength * Math.sin(k * angle)) / k;
    });
  }

  nudge(x: number, y: number): void {
    this.x.velocity += x;
    this.y.velocity += y;
  }

  /** Lean into a direction of travel. */
  stretch(angle: number, amount: number): void {
    this.waves[0][0].target = amount * Math.cos(2 * angle);
    this.waves[0][1].target = amount * Math.sin(2 * angle);
  }

  /** The waves as drawn: never so tall, for its size, that the shape ties itself up. */
  bulges(): number[] {
    const flat = this.waves.flatMap(([a, b]) => [a.value, b.value]);
    const height = Math.hypot(...flat);
    const limit = Math.min(this.halfWidth.value, this.halfHeight.value) * 0.3;
    const gain = height > 0.01 ? (limit * Math.tanh(height / limit)) / height : 1;
    return flat.map((value) => value * gain);
  }

  get radius(): number {
    const most = Math.min(this.halfWidth.value, this.halfHeight.value);
    const least = Math.min(this.corner, most);
    return least + (most - least) * Math.min(1, Math.max(0, this.round.value));
  }

  /** Moves on by `seconds`. Fixed inner steps keep it the same at any frame rate. */
  advance(seconds: number): void {
    this.owed += Math.min(seconds, 0.1);
    while (this.owed >= STEP) {
      this.owed -= STEP;
      for (const s of this.springs) advance(s, STEP);
    }
    this.halfWidth.value = Math.max(1, this.halfWidth.value);
    this.halfHeight.value = Math.max(1, this.halfHeight.value);
  }

  get settled(): boolean {
    return this.springs.every((s) => still(s, s === this.round ? 0.004 : 0.2));
  }

  /** Skips to the end, for people who asked for less motion. */
  settle(): void {
    for (const s of this.springs) {
      s.value = s.target;
      s.velocity = 0;
    }
  }
}
