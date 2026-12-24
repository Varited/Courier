import type { ShellInfo } from '../../lib/platform';
import type { PillMode } from '../../state/courier-store';

export interface PillShape {
  width: number;
  height: number;
  radius: number;
  /** Height of the always-visible top row. */
  bar: number;
}

/** Clear space kept around the pill inside its native window, for its shadow. */
export const WINDOW_MARGIN = 24;

/** One curve for the web shape and the native glass, so they move as one. */
export const MORPH = { ease: [0.32, 0.72, 0, 1] as const, durationMs: 420 };

const OPEN_WIDTH: Record<Exclude<PillMode, 'idle'>, number> = {
  expanded: 384,
  compose: 384,
  transferring: 384,
  incoming: 384,
  drop: 336,
  delivered: 336,
  notice: 336,
};

export function pillShape(
  mode: PillMode,
  pill: Pick<ShellInfo['pill'], 'style' | 'notchWidth' | 'notchHeight'>,
  contentHeight: number,
  busy: boolean,
): PillShape {
  const notched = pill.style === 'notch';
  const bar = notched ? Math.max(30, pill.notchHeight) : 44;

  if (mode === 'idle') {
    if (notched) {
      // Two ears either side of the camera, like a Live Activity.
      return { width: pill.notchWidth + (busy ? 152 : 112), height: bar, radius: 11, bar };
    }
    return { width: busy ? 216 : 164, height: bar, radius: bar / 2, bar };
  }

  // Leave room for a title and a close hint beside the camera.
  const width = notched ? Math.max(OPEN_WIDTH[mode], pill.notchWidth + 196) : OPEN_WIDTH[mode];
  return { width, height: bar + contentHeight, radius: 26, bar };
}

/** Native window size for a shape. A notch pill touches the screen's top edge. */
export function windowSize(shape: PillShape, style: ShellInfo['pill']['style']) {
  return {
    width: Math.ceil(shape.width) + WINDOW_MARGIN * 2,
    height: Math.ceil(shape.height) + WINDOW_MARGIN * (style === 'notch' ? 1 : 2),
  };
}
