import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotionConfig,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { flightPath, pointOn, type Point } from '../../lib/flight';
import { Jelly } from '../../lib/jelly';
import { getPillSpot, showOwnWindow, startWindowDrag } from '../../lib/platform';
import { play, wakeSound, WELCOME_CHORD_AT } from '../../lib/sound';
import { swoop } from '../../lib/swoop';
import { useShell, type Shell } from '../../lib/useShell';
import { useCourierStore } from '../../state/courier-store';
import { pillShape } from '../pill/geometry';
import { Envelope } from '../ui';
import { Dawn, type Flash } from './Dawn';
import { Sky } from './sky';
import { AccountStep, LookStep, PillStep, PracticeStep, type StepProps } from './steps';

const STEPS: { name: string; Step: (props: StepProps) => React.JSX.Element }[] = [
  { name: 'Your account', Step: AccountStep },
  { name: 'Theme', Step: LookStep },
  { name: 'The pill', Step: PillStep },
  { name: 'Practice', Step: PracticeStep },
];

/**
 * `sealed`  a letter waiting to be opened, where sound needs a click first
 * `flight`  the envelope coming in, over the desktop itself if it can
 * `hello`   the window has burst out of the envelope and the greeting is out
 * `steps`   the sheet is open and there are things to choose
 * `leaving` the window has become a pill and is on its way to its place
 */
type Phase = 'dark' | 'sealed' | 'flight' | 'hello' | 'steps' | 'leaving';

const ENVELOPE = 132;
/** A page has no edge to show, so there the jelly is let out past all of it. */
const BLEED = 320;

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

function useWindowSize() {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const read = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return size;
}

/** The envelope on its way in: once round a loop, then level for the landing. */
function Arrival({ progress, sky, middle }: { progress: MotionValue<number>; sky: () => Sky | null; middle: Point }) {
  const at = useMemo(() => swoop(window.innerWidth, window.innerHeight, middle), [middle]);
  const pose = useTransform(progress, at);
  const x = useTransform(pose, (p) => p.x);
  const y = useTransform(pose, (p) => p.y);
  const rotate = useTransform(progress, (value) => {
    const { angle } = at(value);
    const level = Math.max(0, (value - 0.8) / 0.2) ** 2;
    return angle + (-360 - angle) * level;
  });
  // Small and far, near at the bottom of the loop, then right up close.
  const scale = useTransform(progress, [0, 0.35, 0.6, 1], [0.42, 0.85, 0.6, 1.1]);
  const roll = useTransform(progress, [0, 0.3, 0.75, 1], [0, -34, 30, 0]);
  useMotionValueEvent(progress, 'change', (value) => {
    if (value >= 1) return;
    // Several knots a frame, or a fast pass would draw the ribbon with corners.
    for (const back of [0.008, 0.004, 0]) {
      const p = at(value - back);
      sky()?.trail(p.x, p.y, p.angle);
    }
  });
  return (
    <motion.div className="absolute left-0 top-0 z-20" style={{ x, y, rotate, scale, rotateX: roll, transformPerspective: 700 }}>
      <span className="block -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_14px_14px_rgba(5,10,23,0.35)]">
        <Envelope width={ENVELOPE} />
      </span>
    </motion.div>
  );
}

/** The envelope once it has let go of what was in it. It drops out of the way. */
function Spent({ middle }: { middle: Point }) {
  return (
    <motion.div
      className="pointer-events-none absolute left-0 top-0 z-10"
      initial={{ x: middle.x, y: middle.y, rotate: 0, scaleX: 1.35, scaleY: 0.72, opacity: 1 }}
      animate={{
        x: middle.x + 90,
        y: [middle.y, middle.y - 120, window.innerHeight + 140],
        rotate: [0, -16, 230],
        scaleX: [1.35, 1, 1],
        scaleY: [0.72, 1, 1],
      }}
      transition={{ duration: 1.15, times: [0, 0.24, 1], ease: ['easeOut', [0.5, 0, 0.9, 0.6]] }}
    >
      <span className="block -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_14px_14px_rgba(5,10,23,0.35)]">
        <Envelope width={ENVELOPE} open />
      </span>
    </motion.div>
  );
}

/** Letters thrown out of the envelope, turning over as they find their places. */
function Burst({ text }: { text: string }) {
  const reduceMotion = useReducedMotionConfig();
  const total = text.length;
  let index = -1;
  return (
    <h1
      className="display text-center text-[clamp(3rem,10.5cqw,6.75rem)] text-white [perspective:900px]"
      aria-label={text.replace('\n', ' ')}
    >
      {text.split('\n').map((line, row) => (
        <span key={line} className="block whitespace-nowrap [transform-style:preserve-3d]" aria-hidden="true">
          {line.split('').map((letter, column) => {
            index += 1;
            const fromMiddle = column - (line.length - 1) / 2;
            const delay = 0.2 + (index / total) * 0.3;
            return (
              <motion.span
                key={column}
                className="inline-block whitespace-pre"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        x: `${-fromMiddle * 0.6}em`,
                        y: `${row === 0 ? 0.9 : -0.1}em`,
                        scale: 0.1,
                        rotate: fromMiddle * 22,
                        rotateX: -160,
                      }
                }
                animate={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, rotateX: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 190,
                  damping: 13,
                  delay,
                  opacity: { duration: 0.12, delay },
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

/** Where the pill will be on a web page, which has no pill window to ask about. */
function pageSpot(shell: Shell, width: number, height: number): Point {
  if (shell.pill.style === 'taskbar') return { x: width / 2, y: height - 24 };
  return { x: width / 2, y: shell.pill.style === 'notch' ? shell.pill.notchHeight / 2 : 26 };
}

/**
 * The first run. `onLeaving` fires when what is behind may show again,
 * `onLanded` when the pill should be there, and `onDone` when it is all over.
 */
export function Welcome({
  onLeaving,
  onLanded,
  onDone,
}: {
  onLeaving?: () => void;
  onLanded?: () => void;
  onDone: () => void;
}) {
  const store = useCourierStore();
  const shell = useShell();
  const reduceMotion = useReducedMotionConfig();
  const { width, height } = useWindowSize();
  // On the desktop the window stands free, with the desktop all round it.
  const free = shell.window === 'welcome' && shell.seeThrough;
  const box = useMemo(
    () =>
      free
        ? { width: Math.min(1080, width - 120), height: Math.min(740, height - 100) }
        : { width: width, height: height },
    [free, height, width],
  );
  const reach = free ? 0 : BLEED;
  const middle = useMemo(() => ({ x: width / 2, y: height / 2 }), [height, width]);

  const [phase, setPhase] = useState<Phase>('dark');
  const [step, setStep] = useState(0);
  // 0 on the way in from the greeting, when the paper has to open first.
  const [direction, setDirection] = useState(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [jelly] = useState(() => new Jelly(ENVELOPE * 0.8, ENVELOPE * 0.5));
  const bloom = useMotionValue(0);
  const paper = useMotionValue(0);
  const pill = useMotionValue(0);
  const progress = useMotionValue(0);
  const [tripX, tripY, windowOpacity] = [useMotionValue(0), useMotionValue(0), useMotionValue(1)];
  const stage = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const skyCanvas = useRef<HTMLCanvasElement>(null);
  const skyRef = useRef<Sky | null>(null);
  const sky = useCallback(() => skyRef.current, []);
  const { finishWelcome, soundsEnabled } = store;

  useLayoutEffect(() => {
    if (!skyCanvas.current || reduceMotion) return undefined;
    const made = new Sky(skyCanvas.current);
    skyRef.current = made;
    return () => {
      made.stop();
      skyRef.current = null;
    };
  }, [reduceMotion]);

  // The words ride on the jelly, so a shove moves them too.
  const ride = useCallback(() => {
    if (content.current) {
      content.current.style.transform = `translate(${jelly.x.value.toFixed(2)}px, ${jelly.y.value.toFixed(2)}px)`;
    }
  }, [jelly]);

  const awake = phase === 'hello' || phase === 'steps';
  useEffect(() => {
    if (!awake) return;
    jelly.resize(box.width + reach, box.height + reach);
    if (reduceMotion) jelly.settle();
  }, [awake, box, jelly, reach, reduceMotion]);

  const dawn = useCallback(() => {
    setPhase('hello');
    if (reduceMotion) {
      bloom.set(1);
      return;
    }
    bloom.set(0.3);
    void animate(bloom, 1, { duration: 2, ease: [0.16, 0.7, 0.3, 1] });
    // Not the same from every side, or it would look like a balloon.
    for (let i = 0; i < 5; i += 1) jelly.poke(Math.random() * Math.PI * 2, 340 + Math.random() * 420);
    const air = skyRef.current;
    air?.ring(middle.x, middle.y, Math.max(width, height) * 0.62);
    air?.ring(middle.x, middle.y, Math.max(width, height) * 0.4, '#8fb4ff', 0.09);
    air?.burst(middle.x, middle.y, width < 600 ? 34 : 84, Math.min(1500, width * 0.95));
  }, [bloom, height, jelly, middle, reduceMotion, width]);

  // The desktop app may make sound at once. A browser wants a click first, and
  // breaking a seal is a better reason to ask for one than a "tap to start".
  const [askedForSound] = useState(soundsEnabled);
  const dawnRef = useRef(dawn);
  dawnRef.current = dawn;
  useEffect(() => {
    let active = true;
    let flight: { stop: () => void } | undefined;
    void showOwnWindow()
      .catch(() => undefined)
      .then(untilVisible)
      .then(() => (askedForSound ? wakeSound() : true))
      .then((audible) => {
        if (!active) return;
        if (!audible) {
          setPhase('sealed');
        } else if (reduceMotion) {
          play('unseal');
          dawnRef.current();
        } else {
          setPhase('flight');
          play('welcome');
          flight = animate(progress, 1, {
            duration: WELCOME_CHORD_AT,
            ease: [0.3, 0.25, 0.68, 0.9],
            onComplete: () => active && dawnRef.current(),
          });
        }
      });
    return () => {
      active = false;
      flight?.stop();
    };
  }, [askedForSound, progress, reduceMotion]);

  const left = useRef(false);
  const leave = useCallback(async () => {
    if (left.current) return;
    left.current = true;
    if (reduceMotion) {
      onLeaving?.();
      onLanded?.();
      finishWelcome();
      onDone();
      return;
    }
    const spot = (await getPillSpot().catch(() => null)) ?? pageSpot(shell, width, height);
    const rest = pillShape('idle', shell.pill, 0, false);
    setPhase('leaving');
    onLeaving?.();
    play('send');

    // First it draws itself in and cools to the pill's own colour...
    jelly.tune(15, 0.72);
    jelly.resize(rest.width, rest.height, 1);
    jelly.poke(Math.PI / 2, 260);
    void animate(paper, 0, { duration: 0.32, ease: 'easeOut' });
    void animate(pill, 1, { duration: 0.42, ease: 'easeInOut' });
    await animate(0, 1, { duration: 0.5 });

    // ...then it flies to where the pill lives, leaning into the turns.
    const route = flightPath(middle, spot);
    // The usual curve climbs above both ends. This one must stay on screen.
    route.bend = { x: middle.x + (spot.x >= middle.x ? -1 : 1) * width * 0.16, y: (middle.y * 2 + spot.y) / 3 };
    let flown = 0;
    await animate(0, 1, {
      duration: 0.72,
      ease: [0.55, 0, 0.3, 1],
      onUpdate: (value) => {
        const p = pointOn(route, value);
        tripX.set(p.x - middle.x);
        tripY.set(p.y - middle.y);
        // Fill in between frames, or a fast pass draws the ribbon with corners.
        for (let i = 1; i <= 4; i += 1) {
          const q = pointOn(route, flown + ((value - flown) * i) / 4);
          skyRef.current?.trail(q.x, q.y, q.angle);
        }
        flown = value;
        jelly.stretch((-p.angle * Math.PI) / 180, 11 * Math.sin(Math.PI * value));
      },
    });
    jelly.stretch(0, 0);
    skyRef.current?.ring(spot.x, spot.y, 170, '#8fb4ff');
    skyRef.current?.burst(spot.x, spot.y, 20, 420);
    play('step', 4);
    onLanded?.();
    finishWelcome();
    // The real pill comes up underneath before this one lets go.
    void animate(windowOpacity, 0, { duration: 0.16, delay: 0.14 });
    window.setTimeout(onDone, 950);
  }, [
    finishWelcome, height, jelly, middle, onDone, onLanded, onLeaving, paper, pill,
    reduceMotion, shell, tripX, tripY, width, windowOpacity,
  ]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void leave();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leave]);

  /** Pushes the whole window the way the pages are turning. */
  const shove = useCallback(
    (way: number) => {
      if (reduceMotion) return;
      jelly.nudge(-way * 420, 0);
      jelly.poke(way > 0 ? Math.PI : 0, 260);
    },
    [jelly, reduceMotion],
  );

  const next = useCallback(() => {
    if (step >= STEPS.length - 1) {
      void leave();
      return;
    }
    play('step', step + 1);
    setDirection(1);
    setStep(step + 1);
    shove(1);
  }, [leave, shove, step]);

  const back = useCallback(() => {
    play('step', 0);
    shove(-1);
    if (step > 0) {
      setDirection(-1);
      setStep(step - 1);
      return;
    }
    setPhase('hello');
    void animate(paper, 0, { duration: reduceMotion ? 0 : 0.7, ease: [0.4, 0, 0.2, 1] });
  }, [paper, reduceMotion, shove, step]);

  const begin = () => {
    setDirection(0);
    setPhase('steps');
    play('step', 0);
    if (!reduceMotion) for (const side of [0.6, 2.5, 4.7]) jelly.poke(side, 330);
    void animate(paper, 1, { duration: reduceMotion ? 0 : 1.05, ease: [0.3, 0.8, 0.25, 1] });
  };

  const verdict = useCallback(
    (tone: Flash['tone']) => {
      setFlash((last) => ({ id: (last?.id ?? 0) + 1, tone }));
      if (reduceMotion) return;
      // Good news swells. Bad news shakes its head.
      if (tone === 'bad') jelly.nudge(900, 0);
      else for (const side of [0, Math.PI / 2]) jelly.poke(side, 420);
    },
    [jelly, reduceMotion],
  );

  // Keep the keyboard, and a screen reader's place, with what just appeared.
  useEffect(() => {
    if (phase === 'steps') stage.current?.focus({ preventScroll: true });
  }, [phase, step]);

  const { name, Step } = STEPS[step];
  const inSteps = phase === 'steps';
  const leaving = phase === 'leaving';

  return (
    <div
      className="fixed inset-0 z-[60] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Courier"
    >
      {free ? (
        // Turns the desktop down a little while the window has the floor.
        <motion.div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(5,10,23,0.5),rgba(5,10,23,0.16)_75%)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: awake ? 1 : 0 }}
          transition={{ duration: 0.6 }}
        />
      ) : (
        (!leaving || shell.window === 'welcome') && <div aria-hidden="true" className="absolute inset-0 bg-[#050a17]" />
      )}

      <motion.div className="absolute inset-0" style={{ x: tripX, y: tripY, opacity: windowOpacity }}>
        <Dawn
          jelly={jelly}
          free={free}
          awake={awake || leaving}
          width={box.width}
          height={box.height}
          bloom={bloom}
          paper={paper}
          pill={pill}
          flash={flash}
          open={inSteps}
          onStep={ride}
        />
      </motion.div>

      {shell.window === 'welcome' && !free && (
        // Without a frame there is nothing else to move the window by.
        <div className="absolute inset-x-0 top-0 z-20 h-9" onMouseDown={() => void startWindowDrag()} />
      )}

      {phase === 'flight' && <Arrival progress={progress} sky={sky} middle={middle} />}
      {awake && !reduceMotion && <Spent middle={middle} />}

      {phase === 'sealed' && (
        <motion.div
          className="absolute inset-0 flex items-center justify-center text-white"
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
          <p className="absolute inset-x-0 top-1/2 mt-26 text-center text-[17px] font-semibold">
            There is a letter for you. Open it.
          </p>
        </motion.div>
      )}

      <div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ width: box.width, height: box.height }}
      >
        <div ref={content} className="@container relative h-full w-full">
          <AnimatePresence>
            {phase === 'hello' && (
              <motion.div
                key="hello"
                className="absolute inset-0 flex flex-col items-center justify-center px-6"
                exit={{ opacity: 0, scale: reduceMotion ? 1 : 1.18, filter: 'blur(10px)' }}
                transition={{ duration: 0.3 }}
              >
                <Burst text={'Meet your\ncourier.'} />
                <motion.div
                  className="mt-7 flex flex-col items-center"
                  initial={{ opacity: 0, y: reduceMotion ? 0 : 30 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: reduceMotion ? 0 : 1.25, type: 'spring', stiffness: 170, damping: 17 }}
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
                    onClick={() => void leave()}
                    className="mt-3 rounded-lg px-3 py-2 text-[14px] font-medium text-white/85 hover:text-white focus-visible:outline-white"
                  >
                    Skip the tour
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {inSteps && (
              <motion.div
                key="steps"
                className={`absolute inset-0 overflow-hidden ${free ? 'rounded-[24px]' : ''}`}
                exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.8, transition: { duration: 0.12 } }}
              >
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
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, x: way * 150, scale: 0.94, rotate: way * 2.5, filter: 'blur(8px)' },
                          here: (way: number) => {
                            const delay = way === 0 && !reduceMotion ? 0.42 : 0;
                            return {
                              opacity: 1,
                              x: 0,
                              scale: 1,
                              rotate: 0,
                              filter: 'blur(0px)',
                              transition: {
                                type: 'spring',
                                stiffness: 260,
                                damping: 22,
                                delay,
                                opacity: { duration: 0.25, delay },
                                filter: { duration: 0.25, delay },
                              },
                            };
                          },
                          exit: (way: number) =>
                            reduceMotion
                              ? { opacity: 0 }
                              : {
                                  opacity: 0,
                                  x: way * -120,
                                  scale: 0.94,
                                  rotate: way * -2.5,
                                  filter: 'blur(8px)',
                                  transition: { duration: 0.18, ease: 'easeIn' },
                                },
                        }}
                        initial="enter"
                        animate="here"
                        exit="exit"
                      >
                        <Step onNext={next} onBack={back} onVerdict={verdict} />
                      </motion.section>
                    </AnimatePresence>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <canvas ref={skyCanvas} aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 h-full w-full" />
    </div>
  );
}
