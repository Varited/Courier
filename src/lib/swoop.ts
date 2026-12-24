import type { Point } from './flight';

export interface Pose extends Point {
  /** Heading in degrees. Keeps counting through a loop instead of jumping. */
  angle: number;
}

const SAMPLES = 260;

function cubic(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t;
  const mix = (p: number, q: number, r: number, s: number) =>
    u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
  return { x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) };
}

/**
 * The welcome envelope's way in: up from the lower left, once round a loop, and
 * a climb to `end`. Returns the pose at an even fraction of the distance flown.
 */
export function swoop(width: number, height: number, end: Point): (progress: number) => Pose {
  const radius = Math.min(height * 0.19, width * 0.15);
  const foot = { x: end.x - Math.max(radius * 1.55, width * 0.17), y: end.y + height * 0.2 };
  const start = { x: -120, y: height * 0.7 };
  const middle = { x: foot.x, y: foot.y - radius };
  const reach = foot.x - start.x;

  const points: Point[] = [];
  const each = (count: number, at: (t: number) => Point) => {
    for (let i = points.length ? 1 : 0; i <= count; i += 1) points.push(at(i / count));
  };
  each(70, (t) =>
    cubic(start, { x: start.x + reach * 0.3, y: height * 0.95 }, { x: foot.x - reach * 0.35, y: foot.y }, foot, t),
  );
  each(120, (t) => ({
    x: middle.x + radius * Math.sin(t * Math.PI * 2),
    y: middle.y + radius * Math.cos(t * Math.PI * 2),
  }));
  each(70, (t) =>
    cubic(foot, { x: foot.x + radius * 1.1, y: foot.y }, { x: end.x - radius * 0.75, y: end.y + radius * 0.16 }, end, t),
  );

  const travelled = [0];
  for (let i = 1; i < points.length; i += 1) {
    travelled.push(travelled[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  const total = travelled[travelled.length - 1];
  const poses: Pose[] = [];
  let cursor = 1;
  let previous = 0;
  for (let i = 0; i <= SAMPLES; i += 1) {
    const goal = (total * i) / SAMPLES;
    while (cursor < points.length - 1 && travelled[cursor] < goal) cursor += 1;
    const [a, b] = [points[cursor - 1], points[cursor]];
    const span = travelled[cursor] - travelled[cursor - 1] || 1;
    const t = (goal - travelled[cursor - 1]) / span;
    let angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    // The same heading, whichever turn of the circle is nearest the last one.
    angle += 360 * Math.round((previous - angle) / 360);
    previous = angle;
    poses.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle });
  }

  return (progress) => {
    const at = Math.min(1, Math.max(0, progress)) * SAMPLES;
    const i = Math.min(SAMPLES - 1, Math.floor(at));
    const t = at - i;
    const mix = (key: keyof Pose) => poses[i][key] + (poses[i + 1][key] - poses[i][key]) * t;
    return { x: mix('x'), y: mix('y'), angle: mix('angle') };
  };
}
