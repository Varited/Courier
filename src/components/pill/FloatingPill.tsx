import { AnimatePresence, motion, MotionConfig, useReducedMotionConfig } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { resizePillWindow, shapePillGlass, startWindowDrag } from '../../lib/platform';
import { useShell } from '../../lib/useShell';
import { isHeld, useCourierStore, type PillMode } from '../../state/courier-store';
import { CourierMark } from '../CourierMark';
import { TextMorph } from '../effects/text-morph';
import { OnlineDot, percentOf } from '../ui';
import { CALM_MS, canStand, MORPH, pillShape, windowSize } from './geometry';
import { LensFilter } from './LensFilter';
import { PillDialogContext, useTurn, VIEWS } from './views';

/** Views that dismiss themselves once they have been read. */
const LINGER_MS: Partial<Record<PillMode, number>> = { delivered: 4200, notice: 9000 };

/** Measures the view that is on screen, so the pill always fits its content. */
function View({
  mode,
  rising,
  onHeight,
}: {
  mode: Exclude<PillMode, 'idle'>;
  rising: boolean;
  onHeight: (height: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const Content = VIEWS[mode];
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    onHeight(node.offsetHeight);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => onHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [onHeight]);
  return (
    <div ref={ref} className={cn('px-4', rising ? 'pb-1.5 pt-4' : 'pb-4 pt-1.5')}>
      <Content />
    </div>
  );
}

function Ring({ percent }: { percent: number }) {
  const length = 2 * Math.PI * 7;
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" className="-rotate-90">
      <circle cx="9" cy="9" r="7" stroke="var(--line)" strokeWidth="3" />
      <motion.circle
        cx="9"
        cy="9"
        r="7"
        stroke="var(--edge-red)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={length}
        initial={false}
        animate={{ strokeDashoffset: length * (1 - percent / 100) }}
      />
    </svg>
  );
}

function titleFor(mode: PillMode, incoming: boolean, held: boolean): string {
  switch (mode) {
    case 'drop':
      return 'Drop it';
    case 'compose':
      return 'Send to';
    case 'transferring':
      return incoming ? 'Receiving' : 'Sending';
    case 'incoming':
      return 'For you';
    case 'delivered':
      if (held) return 'On hold';
      return incoming ? 'Received' : 'Delivered';
    case 'notice':
      return 'Heads up';
    default:
      return 'Courier';
  }
}

/**
 * Motion drops every change of size where the system asks for less motion. The
 * pill makes its own calmer one instead, so it is told not to, and only what is
 * inside the pill follows the system.
 */
export function FloatingPill() {
  const reduceMotion = !!useReducedMotionConfig();
  return (
    <MotionConfig reducedMotion="never">
      <Pill reduceMotion={reduceMotion} />
    </MotionConfig>
  );
}

function Pill({ reduceMotion }: { reduceMotion: boolean }) {
  const store = useCourierStore();
  const shell = useShell();
  const host = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const fileDialogOpen = useRef(false);
  const [contentHeight, setContentHeight] = useState(200);

  const native = shell.window === 'pill';
  const { style } = shell.pill;
  const mode: PillMode = store.dragActive ? 'drop' : store.pillMode;
  const open = mode !== 'idle';
  const transfer = store.activeTransfer;
  const percent = transfer ? percentOf(transfer) : 0;
  const online = store.connections.filter((person) => person.online).length;
  const upright = store.uprightPill && canStand(style);
  const standing = upright && !open;
  const turn = useTurn();
  const shape = pillShape(mode, shell.pill, contentHeight, transfer !== null, upright);
  const frame = windowSize(shape, shell.pill);
  const durationMs = reduceMotion ? CALM_MS : MORPH.durationMs;
  const closeDurationMs = reduceMotion ? CALM_MS : 280;

  // Grow immediately before the shape needs room; shrink once after the morph
  // finishes. Skip redundant resizes so the pill never bounces or flickers.
  const lastFrame = useRef(frame);
  useEffect(() => {
    if (!native) return undefined;
    const from = lastFrame.current;
    if (from.width === frame.width && from.height === frame.height) return undefined;
    const growing = frame.width > from.width || frame.height > from.height;
    if (growing) {
      lastFrame.current = frame;
      void resizePillWindow(frame.width, frame.height);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      lastFrame.current = frame;
      void resizePillWindow(frame.width, frame.height);
    }, (open ? durationMs : closeDurationMs) + 60);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, frame.width, frame.height, durationMs, closeDurationMs, open]);

  useEffect(() => {
    if (!native || style !== 'glass') return;
    void shapePillGlass({ width: shape.width, height: shape.height, radius: shape.radius, durationMs });
  }, [native, style, shape.width, shape.height, shape.radius, durationMs]);

  const { pillMode, setPillMode } = store;
  useEffect(() => {
    const linger = LINGER_MS[pillMode];
    if (!linger) return undefined;
    const timer = window.setTimeout(() => setPillMode('idle'), linger);
    return () => window.clearTimeout(timer);
  }, [pillMode, setPillMode]);

  // The quick panel is a glance: look away and it folds. Nothing else does.
  // Never fold while the OS file dialog is open, or the hidden <input> unmounts
  // and the pill glitches mid-resize.
  useEffect(() => {
    if (pillMode === 'idle') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPillMode('idle');
    };
    const fold = () => {
      if (fileDialogOpen.current) return;
      if (pillMode === 'expanded') setPillMode('idle');
    };
    const onPointer = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) fold();
    };
    const onFocus = () => {
      if (!fileDialogOpen.current) return;
      window.setTimeout(() => {
        fileDialogOpen.current = false;
      }, 300);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('focus', onFocus);
    if (native) window.addEventListener('blur', fold);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', fold);
    };
  }, [native, pillMode, setPillMode]);

  // Closing never stops a transfer, and opening returns to whatever is going on.
  const toggle = () => {
    if (dragged.current) return;
    if (pillMode !== 'idle') setPillMode('idle');
    else if (store.incoming) setPillMode('incoming');
    else if (transfer) setPillMode('transferring');
    else if (store.selectedFile) setPillMode('compose');
    else setPillMode('expanded');
  };

  const within = reduceMotion ? 'always' : 'never';
  const incomingFile =
    mode === 'delivered'
      ? store.settledTransfer?.direction === 'incoming'
      : transfer?.direction === 'incoming';
  const notched = style === 'notch';
  // On a taskbar or mobile screen the pill grows upwards, so its bar is the bottom row.
  const rising = (style === 'taskbar' || style === 'mobile') && shell.pill.anchor === 'bottom';
  const verdict = mode === 'delivered' ? 'good' : mode === 'notice' ? 'bad' : undefined;
  const morph =
    reduceMotion || (style === 'glass' && native)
      ? { duration: (open ? durationMs : closeDurationMs) / 1000, ease: MORPH.ease }
      : open
        ? { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.9 }
        : { duration: closeDurationMs / 1000, ease: MORPH.ease };

  return (
    <motion.div
      ref={host}
      data-testid="floating-pill"
      data-style={style}
      data-open={open}
      data-upright={standing}
      data-verdict={verdict}
      className="pill relative shrink-0 select-none"
      initial={false}
      animate={{ width: shape.width, height: shape.height }}
      whileHover={!open && !notched && !native && !reduceMotion ? { scale: 1.04 } : undefined}
      transition={morph}
    >
      {style === 'glass' && !native && <LensFilter />}
      {notched && (
        <>
          <span className="pill-shoulder" data-side="left" />
          <span className="pill-shoulder" data-side="right" />
        </>
      )}
      <motion.div
        className={cn('pill-surface isolate absolute inset-0 overflow-hidden', style === 'glass' && !native && 'lens')}
        initial={false}
        animate={{
          borderTopLeftRadius: notched ? 0 : shape.radius,
          borderTopRightRadius: notched ? 0 : shape.radius,
          borderBottomLeftRadius: shape.radius,
          borderBottomRightRadius: shape.radius,
        }}
        transition={morph}
      >
        {verdict && <span key={verdict} aria-hidden="true" className="pill-verdict" data-rising={rising} />}
        <button
          type="button"
          aria-label="Toggle Courier pill"
          aria-expanded={open}
          onClick={toggle}
          onContextMenu={(event) => {
            event.preventDefault();
            turn?.();
          }}
          onPointerDown={(event) => {
            press.current = { x: event.clientX, y: event.clientY };
            dragged.current = false;
          }}
          onPointerMove={(event) => {
            if (!press.current || dragged.current || !native || notched) return;
            if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 5) {
              dragged.current = true;
              void startWindowDrag();
              // The OS keeps the release for itself, so no click follows a drag.
              // Left armed, this guard would swallow the next real click.
              window.setTimeout(() => {
                dragged.current = false;
                press.current = null;
              }, 300);
            }
          }}
          onPointerUp={() => {
            press.current = null;
          }}
          className={cn(
            'absolute inset-x-0 flex items-center -outline-offset-[3px]',
            rising ? 'bottom-0' : 'top-0',
            standing && !store.authUser ? 'justify-center' : 'justify-between',
            standing ? 'flex-col py-4' : notched && !open ? 'px-3.5' : style === 'taskbar' && !open ? 'px-3' : 'px-4',
          )}
          style={{ height: shape.bar, borderRadius: 'inherit' }}
        >
          <span className="flex min-w-0 items-center gap-2">
            {(!open || !notched) && (
              <motion.span
                className={cn('flex justify-center', standing && 'h-[30px] w-[30px] items-center')}
                initial={false}
                // Its nose points this far off straight up.
                animate={{ rotate: standing ? -50 : 0 }}
                transition={morph}
              >
                <CourierMark size={notched || (style === 'taskbar' && !open) ? 26 : 30} />
              </motion.span>
            )}
            {open && (
              <MotionConfig reducedMotion={within}>
                <TextMorph className="whitespace-nowrap text-[13px] font-semibold">
                  {titleFor(mode, !!incomingFile, !!store.settledTransfer && isHeld(store.settledTransfer))}
                </TextMorph>
              </MotionConfig>
            )}
          </span>
          {!open && (store.authUser || !standing) && (
            <motion.span
              key={transfer ? 'busy' : store.incoming ? 'incoming' : 'online'}
              className={cn(
                'num flex items-center gap-1.5 whitespace-nowrap font-semibold',
                standing ? 'flex-col text-[12px]' : 'text-[13px]',
              )}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.16, delay: reduceMotion ? 0 : 0.12, ease: MORPH.ease }}
            >
              {transfer ? (
                <>
                  <Ring percent={percent} /> {percent}%
                </>
              ) : store.incoming ? (
                <span className="rounded-full bg-red px-2 text-[12px] font-bold leading-5 text-[#1a0503]">{standing ? '1' : '1 new'}</span>
              ) : !store.authUser ? (
                'Sign in'
              ) : (
                <>
                  <OnlineDot online={online > 0} /> {online}
                  {!notched && !standing && style !== 'taskbar' && ' online'}
                </>
              )}
            </motion.span>
          )}
        </button>

        <div
          className="absolute"
          style={{
            ...(rising ? { bottom: shape.bar } : { top: shape.bar }),
            left: '50%',
            // Fixed to the open width, so text never reflows during the morph.
            width: open ? shape.width : pillShape('expanded', shell.pill, 0, false).width,
            transform: 'translateX(-50%)',
          }}
        >
          <AnimatePresence initial={false}>
            {mode !== 'idle' && (
              <motion.div
                key={mode}
                className={cn('absolute inset-x-0', rising ? 'bottom-0' : 'top-0')}
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: rising ? 6 : -6, scale: 0.98 }}
                animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  ...(!reduceMotion && { scale: 0.98 }),
                  transition: { duration: 0.1, ease: MORPH.ease },
                }}
                transition={{ duration: 0.22, delay: reduceMotion ? 0 : 0.05, ease: [0.22, 1, 0.36, 1] }}
              >
                <MotionConfig reducedMotion={within}>
                  <PillDialogContext.Provider value={fileDialogOpen}>
                    <View mode={mode} rising={rising} onHeight={setContentHeight} />
                  </PillDialogContext.Provider>
                </MotionConfig>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}
