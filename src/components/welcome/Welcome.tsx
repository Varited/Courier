import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { flightPath, pathData, pointOn } from '../../lib/flight';
import { listenMainHidden, openMainWindow, startWindowDrag } from '../../lib/platform';
import { play, wakeSound, WELCOME_CHORD_AT } from '../../lib/sound';
import { useShell } from '../../lib/useShell';
import { useCourierStore } from '../../state/courier-store';
import { Envelope } from '../ui';
import { Dawn, type Flash } from './Dawn';
import { AccountStep, LookStep, PillStep, PracticeStep, type StepProps } from './steps';

const STEPS: { name: string; Step: (props: StepProps) => React.JSX.Element }[] = [
  { name: 'Your account', Step: AccountStep },
  { name: 'Theme', Step: LookStep },
  { name: 'The pill', Step: PillStep },
  { name: 'Practice', Step: PracticeStep },
];

/**
 * `sealed`  a letter waiting to be opened, where sound needs a click first
 * `flight`  the envelope coming in over a dark field
 * `hello`   the light is up and the greeting is out
 * `steps`   the sheet is open and there are things to choose
 */
type Phase = 'dark' | 'sealed' | 'flight' | 'hello' | 'steps';

function untilVisible(): Promise<void> {
  if (document.visibilityState !== 'hidden') return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', check);
      resolve();
    };
    document.addEventListener('visibilitychange', check);
  });
}

/** An envelope crossing the window, towing a red and blue trail. */
function Arrival({ progress }: { progress: MotionValue<number> }) {
  const { path, d } = useMemo(() => {
    const [w, h] = [window.innerWidth, window.innerHeight];
    const route = flightPath({ x: -90, y: h * 0.96 }, { x: w / 2, y: h * 0.44 });
    return { path: route, d: pathData(route) };
  }, []);
  const spot = useTransform(progress, (value) => pointOn(path, value));
  const x = useTransform(spot, (p) => p.x);
  const y = useTransform(spot, (p) => p.y);
  const rotate = useTransform(progress, (value) => pointOn(path, value).angle * (1 - value));
  const scale = useTransform(progress, [0, 1], [0.55, 1]);
  const length = useTransform(progress, (value) => Math.max(0.001, Math.min(value, (1 - value) * 1.6)));
  const offset = useTransform([progress, length], ([value, tail]) => (value as number) - (tail as number));
  return (
    <>
      <svg className="absolute inset-0 h-full w-full" fill="none" aria-hidden="true">
        {[
          ['var(--edge-red)', -3.5],
          ['var(--edge-blue)', 3.5],
        ].map(([color, shift]) => (
          <motion.path
            key={color}
            d={d}
            stroke={color as string}
            strokeWidth="5"
            strokeLinecap="round"
            transform={`translate(0 ${shift})`}
            style={{ pathLength: length, pathOffset: offset }}
          />
        ))}
      </svg>
      <motion.div className="absolute left-0 top-0" style={{ x, y, rotate, scale }}>
        <span className="block -translate-x-1/2 -translate-y-1/2">
          <Envelope width={132} />
        </span>
      </motion.div>
    </>
  );
}

/** Letters thrown out of the envelope, each settling into its word. */
function Burst({ text }: { text: string }) {
  const reduceMotion = useReducedMotion();
  const total = text.length;
  let index = -1;
  return (
    <h1 className="display text-center text-[clamp(3rem,10.5vw,6.5rem)] text-white" aria-label={text.replace('\n', ' ')}>
      {text.split('\n').map((line) => (
        <span key={line} className="block whitespace-nowrap" aria-hidden="true">
          {line.split('').map((letter, column) => {
            index += 1;
            const fromMiddle = column - (line.length - 1) / 2;
            return (
              <motion.span
                key={column}
                className="inline-block whitespace-pre"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: `${-fromMiddle * 0.55}em`, y: '0.5em', scale: 0.1, rotate: fromMiddle * 16 }
                }
                animate={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 210,
                  damping: 17,
                  delay: 0.12 + (index / total) * 0.22,
                  opacity: { duration: 0.12, delay: 0.12 + (index / total) * 0.22 },
                }}
              >
                {letter}
              </motion.span>
            );
          })}
        </span>
      ))}
    </h1>
  );
}

/** Where the window folds away to: the edge the real pill hangs from. */
function useVanishingPoint(): string {
  const { pill } = useShell();
  if (pill.style === 'taskbar' && pill.anchor === 'bottom') return '80% 100%';
  return '50% 26px';
}

/** The first run: an opening, then four short things to choose or try. */
export function Welcome({ onLeaving }: { onLeaving: () => void }) {
  const store = useCourierStore();
  const shell = useShell();
  const reduceMotion = useReducedMotion();
  const [phase, setPhase] = useState<Phase>('dark');
  const [step, setStep] = useState(0);
  // 0 on the way in from the greeting, when the paper has to open first.
  const [direction, setDirection] = useState(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [leaving, setLeaving] = useState(false);
  const vanish = useVanishingPoint();
  const bloom = useMotionValue(0);
  const paper = useMotionValue(0);
  const progress = useMotionValue(0);
  const stage = useRef<HTMLDivElement>(null);
  const { finishWelcome, soundsEnabled } = store;

  const dawn = useCallback(() => {
    setPhase('hello');
    void animate(bloom, 1, { duration: reduceMotion ? 0 : 2.6, ease: [0.16, 0.7, 0.3, 1] });
  }, [bloom, reduceMotion]);

  // The desktop app may make sound at once. A browser wants a click first, and
  // breaking a seal is a better reason to ask for one than a "tap to start".
  const [askedForSound] = useState(soundsEnabled);
  useEffect(() => {
    let active = true;
    let flight: { stop: () => void } | undefined;
    void openMainWindow().catch(() => undefined);
    void untilVisible()
      .then(() => (askedForSound ? wakeSound() : true))
      .then((audible) => {
        if (!active) return;
        if (!audible) {
          setPhase('sealed');
        } else if (reduceMotion) {
          play('unseal');
          dawn();
        } else {
          setPhase('flight');
          play('welcome');
          flight = animate(progress, 1, {
            duration: WELCOME_CHORD_AT,
            ease: [0.3, 0.1, 0.35, 1],
            onComplete: () => active && dawn(),
          });
        }
      });
    return () => {
      active = false;
      flight?.stop();
    };
  }, [askedForSound, dawn, progress, reduceMotion]);

  const leave = useCallback(() => {
    if (reduceMotion) {
      onLeaving();
      finishWelcome();
      return;
    }
    onLeaving();
    setLeaving(true);
    play('send');
  }, [finishWelcome, onLeaving, reduceMotion]);

  // Closing the window half-way counts as having had enough.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenMainHidden(finishWelcome).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [finishWelcome]);

  const go = useCallback((next: number) => {
    setStep((now) => {
      setDirection(next > now ? 1 : -1);
      return next;
    });
  }, []);

  const next = useCallback(() => {
    if (step >= STEPS.length - 1) {
      leave();
      return;
    }
    play('step', step + 1);
    go(step + 1);
  }, [go, leave, step]);

  const back = useCallback(() => {
    play('step', 0);
    if (step > 0) {
      go(step - 1);
      return;
    }
    setPhase('hello');
    void animate(paper, 0, { duration: reduceMotion ? 0 : 0.7, ease: [0.4, 0, 0.2, 1] });
  }, [go, paper, reduceMotion, step]);

  const begin = () => {
    setDirection(0);
    setPhase('steps');
    play('step', 0);
    void animate(paper, 1, { duration: reduceMotion ? 0 : 1.05, ease: [0.3, 0.8, 0.25, 1] });
  };

  const verdict = useCallback((tone: Flash['tone']) => {
    setFlash((last) => ({ id: (last?.id ?? 0) + 1, tone }));
  }, []);

  // Keep the keyboard, and a screen reader's place, with what just appeared.
  useEffect(() => {
    if (phase === 'steps') stage.current?.focus({ preventScroll: true });
  }, [phase, step]);

  const { name, Step } = STEPS[step];
  const inSteps = phase === 'steps';

  return (
    <motion.div
      className="fixed inset-0 z-[60] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Courier"
      initial={{ clipPath: `circle(150vmax at ${vanish})` }}
      animate={{ clipPath: `circle(${leaving ? '0vmax' : '150vmax'} at ${vanish})` }}
      transition={{ duration: leaving ? 0.85 : 0, ease: [0.62, 0, 0.18, 1] }}
      onAnimationComplete={() => {
        if (leaving) finishWelcome();
      }}
    >
      <Dawn bloom={bloom} paper={paper} flash={flash} open={inSteps} />

      {shell.window === 'main' && shell.os === 'macos' && (
        // Stands in for the title bar macOS hides.
        <div className="absolute inset-x-0 top-0 z-20 h-9" onMouseDown={() => void startWindowDrag()} />
      )}

      {phase === 'flight' && <Arrival progress={progress} />}

      {phase === 'sealed' && (
        <motion.div
          className="absolute inset-0 flex flex-col items-center justify-center gap-9 text-white"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5 }}
        >
          <motion.button
            type="button"
            aria-label="Open the letter"
            className="rounded-lg outline-offset-8"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => {
              play('unseal');
              window.setTimeout(dawn, reduceMotion ? 0 : 320);
            }}
          >
            {/* The letter bobs. The thing you aim at does not. */}
            <motion.span
              className="block"
              animate={reduceMotion ? undefined : { y: [0, -9, 0], rotate: [-2, 1.5, -2] }}
              transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
            >
              <Envelope width={190} />
            </motion.span>
          </motion.button>
          <p className="text-[17px] font-semibold">There is a letter for you. Open it.</p>
        </motion.div>
      )}

      <AnimatePresence>
        {phase === 'hello' && (
          <motion.div
            key="hello"
            className="absolute inset-0 flex flex-col items-center justify-center px-6"
            exit={{ opacity: 0, scale: reduceMotion ? 1 : 1.12, filter: 'blur(10px)' }}
            transition={{ duration: 0.32 }}
          >
            {!reduceMotion && (
              <motion.span
                className="pointer-events-none absolute left-1/2 top-[44%]"
                initial={{ x: '-50%', y: '-50%', scale: 1.15, opacity: 1 }}
                animate={{ scale: 5.5, opacity: 0 }}
                transition={{ duration: 0.75, ease: [0.2, 0.7, 0.3, 1] }}
              >
                <Envelope width={132} open />
              </motion.span>
            )}
            <Burst text={'Meet your\ncourier.'} />
            <motion.div
              className="mt-7 flex flex-col items-center"
              initial={{ opacity: 0, y: reduceMotion ? 0 : 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: reduceMotion ? 0 : 1.15, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="max-w-sm text-center text-[17px] font-medium text-white">
                Files, straight from your hands to theirs.
              </p>
              <button
                type="button"
                autoFocus
                onClick={begin}
                className="group mt-8 inline-flex h-12 items-center gap-2.5 rounded-[14px] bg-white px-6 text-[15px] font-bold text-[#0d1c3a] outline-offset-4 transition-transform duration-150 hover:scale-[1.04] focus-visible:outline-white active:scale-95"
              >
                Get started
                <ArrowRight
                  size={18}
                  strokeWidth={2.4}
                  aria-hidden="true"
                  className="transition-transform group-hover:translate-x-1"
                />
              </button>
              <button
                type="button"
                onClick={leave}
                className="mt-3 rounded-lg px-3 py-2 text-[14px] font-medium text-white/85 hover:text-white focus-visible:outline-white"
              >
                Skip the tour
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {inSteps && (
        <>
          <div
            role="progressbar"
            aria-label={`Step ${step + 1} of ${STEPS.length}`}
            aria-valuemin={0}
            aria-valuemax={STEPS.length}
            aria-valuenow={step + 1}
            className="absolute inset-x-0 top-0 z-10 h-1.5 bg-[#060c1b]/20"
          >
            <motion.div
              className="relative h-full overflow-hidden"
              initial={{ width: '0%' }}
              animate={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
              transition={{ type: 'spring', stiffness: 140, damping: 22 }}
            >
              <div className="airmail airmail-run" />
            </motion.div>
          </div>
          <div className="absolute inset-0 overflow-y-auto overflow-x-hidden">
            <div className="flex min-h-full items-center justify-center px-6 py-12">
              <AnimatePresence mode="wait" initial custom={direction}>
                <motion.section
                  key={step}
                  ref={stage}
                  tabIndex={-1}
                  aria-label={name}
                  className="w-full max-w-108 outline-none"
                  custom={direction}
                  variants={{
                    enter: (way: number) =>
                      reduceMotion ? { opacity: 0 } : { opacity: 0, x: way * 70, scale: 0.97, filter: 'blur(6px)' },
                    here: (way: number) => {
                      const delay = way === 0 && !reduceMotion ? 0.42 : 0;
                      return {
                        opacity: 1,
                        x: 0,
                        scale: 1,
                        filter: 'blur(0px)',
                        transition: {
                          type: 'spring',
                          stiffness: 330,
                          damping: 32,
                          delay,
                          opacity: { duration: 0.25, delay },
                        },
                      };
                    },
                    exit: (way: number) =>
                      reduceMotion ? { opacity: 0 } : { opacity: 0, x: way * -70, scale: 0.97, filter: 'blur(6px)' },
                  }}
                  initial="enter"
                  animate="here"
                  exit="exit"
                  transition={{ type: 'spring', stiffness: 330, damping: 32, opacity: { duration: 0.18 } }}
                >
                  <Step onNext={next} onBack={back} onVerdict={verdict} />
                </motion.section>
              </AnimatePresence>
            </div>
          </div>
        </>
      )}
    </motion.div>
  );
}
