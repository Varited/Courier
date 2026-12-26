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

/** The same on a taskbar, where the pill has neighbours it must not cover. */
const DOCK_MARGIN = 8;
const DOCK_HEADROOM = 12;

type Pill = Pick<ShellInfo['pill'], 'style' | 'dockHeight' | 'anchor'>;

/** Space between a docked pill and the edges of its taskbar. */
const dockGap = (dockHeight: number) => (dockHeight - dockBar(dockHeight)) / 2;
const dockBar = (dockHeight: number) => Math.min(40, Math.max(28, dockHeight - 12));

/** Styles that leave the pill free to stand upright. */
export const canStand = (style: ShellInfo['pill']['style']) => style === 'floating' || style === 'glass';

/** One curve for the web shape and the native glass, so they move as one. */
export const MORPH = { ease: [0.32, 0.72, 0, 1] as const, durationMs: 420 };

/** Where the system asks for less motion: the same change, quick and without a bounce. */
export const CALM_MS = 220;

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
  pill: Pick<ShellInfo['pill'], 'style' | 'notchWidth' | 'notchHeight' | 'dockHeight'>,
  contentHeight: number,
  busy: boolean,
  upright = false,
): PillShape {
  const notched = pill.style === 'notch';
  const docked = pill.style === 'taskbar';
  const mobile = pill.style === 'mobile';
  const bar = notched ? Math.max(30, pill.notchHeight) : docked ? dockBar(pill.dockHeight) : mobile ? 48 : 44;

  if (mode === 'idle') {
    if (notched) {
      // Two ears either side of the camera, like a Live Activity.
      return { width: pill.notchWidth + (busy ? 152 : 112), height: bar, radius: 11, bar };
    }
    if (docked) return { width: busy ? 142 : 112, height: bar, radius: bar / 2, bar };
    if (mobile) return { width: busy ? 196 : 152, height: bar, radius: bar / 2, bar };
    if (upright && canStand(pill.style)) return { width: bar, height: 148, radius: bar / 2, bar: 148 };
    return { width: busy ? 216 : 164, height: bar, radius: bar / 2, bar };
  }

  // Leave room for a title and a close hint beside the camera; clamp on narrow phones.
  const viewportMax =
    typeof window !== 'undefined' && window.innerWidth > 0 ? Math.max(280, window.innerWidth - 32) : OPEN_WIDTH[mode];
  const width = notched
    ? Math.max(OPEN_WIDTH[mode], pill.notchWidth + 196)
    : mobile
      ? Math.min(OPEN_WIDTH[mode], viewportMax)
      : OPEN_WIDTH[mode];
  return { width, height: bar + contentHeight, radius: 26, bar };
}

/** Native window size for a shape. A notch pill touches the screen's top edge. */
export function windowSize(shape: PillShape, { style, dockHeight }: Pick<Pill, 'style' | 'dockHeight'>) {
  if (style === 'taskbar') {
    // At rest the window is exactly as tall as the taskbar and hides nothing else.
    const open = shape.height > shape.bar;
    return {
      width: Math.ceil(shape.width) + DOCK_MARGIN * 2,
      height: Math.ceil(shape.height + dockGap(dockHeight) + (open ? DOCK_HEADROOM : dockGap(dockHeight))),
    };
  }
  return {
    width: Math.ceil(shape.width) + WINDOW_MARGIN * 2,
    height: Math.ceil(shape.height) + WINDOW_MARGIN * (style === 'notch' ? 1 : 2),
  };
}

/** Padding that puts the pill in the right place inside that window. */
export function windowPadding({ style, dockHeight }: Pill): React.CSSProperties {
  if (style === 'notch') return { padding: 0 };
  if (style === 'taskbar') return { paddingInline: DOCK_MARGIN, paddingBlock: dockGap(dockHeight) };
  return { padding: WINDOW_MARGIN };
}
