export interface Point {
  x: number;
  y: number;
}

export interface FlightPath {
  from: Point;
  bend: Point;
  to: Point;
}

/** Rows people can land in, as fractions of the stage. Read left to right. */
const WIDE_SPOTS: Point[] = [
  { x: 0.45, y: 0.56 },
  { x: 0.66, y: 0.36 },
  { x: 0.88, y: 0.56 },
  { x: 0.67, y: 0.8 },
  { x: 0.89, y: 0.22 },
  { x: 0.4, y: 0.87 },
];
const NARROW_SPOTS: Point[] = [
  { x: 0.2, y: 0.53 },
  { x: 0.52, y: 0.49 },
  { x: 0.82, y: 0.56 },
  { x: 0.8, y: 0.82 },
];

export const isNarrow = (width: number) => width < 560;

export function spotsFor(width: number): Point[] {
  return isNarrow(width) ? NARROW_SPOTS : WIDE_SPOTS;
}

export function homeSpot(width: number, height: number): Point {
  return isNarrow(width) ? { x: width * 0.2, y: height * 0.86 } : { x: width * 0.13, y: height * 0.78 };
}

/** A take-off and landing curve: it always climbs above both ends. */
export function flightPath(from: Point, to: Point): FlightPath {
  const reach = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    from,
    to,
    bend: { x: (from.x + to.x) / 2 - reach * 0.06, y: Math.min(from.y, to.y) - reach * 0.13 },
  };
}

export function pathData({ from, bend, to }: FlightPath): string {
  return `M${from.x} ${from.y} Q${bend.x} ${bend.y} ${to.x} ${to.y}`;
}

/** Position and heading (degrees) at `t` along the curve, 0 to 1. */
export function pointOn({ from, bend, to }: FlightPath, t: number): Point & { angle: number } {
  const u = 1 - t;
  const dx = 2 * u * (bend.x - from.x) + 2 * t * (to.x - bend.x);
  const dy = 2 * u * (bend.y - from.y) + 2 * t * (to.y - bend.y);
  return {
    x: u * u * from.x + 2 * u * t * bend.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * bend.y + t * t * to.y,
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}
