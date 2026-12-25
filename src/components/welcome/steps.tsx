import { motion, useReducedMotionConfig } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '../../lib/cn';
import { getLaunchAtLogin, setLaunchAtLogin } from '../../lib/platform';
import type { ThemePreference } from '../../lib/prefs';
import { play } from '../../lib/sound';
import { useShell, type Shell } from '../../lib/useShell';
import { useCourierStore } from '../../state/courier-store';
import { AccountForm } from '../AccountForm';
import { Button, Envelope, Postmark, Row, Stamp, Switch, VerdictMark } from '../ui';
import { PillScene, type Desk } from './PillScene';

export interface StepProps {
  onNext: () => void;
  onBack: () => void;
  /** Washes the backdrop green or red. */
  onVerdict: (tone: 'good' | 'bad') => void;
}

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="mb-6 text-center">
      <h2 className="display text-[32px] sm:text-[38px]">{title}</h2>
      <p className="mx-auto mt-2.5 max-w-84 text-balance text-[15px] text-ink-2">{children}</p>
    </header>
  );
}

function Nav({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <div className="mt-7 flex items-center justify-between gap-3">
      <Button kind="quiet" onClick={onBack}>
        Back
      </Button>
      {children}
    </div>
  );
}

function Continue({ onNext }: { onNext: () => void }) {
  return (
    <Button kind="primary" className="px-6" onClick={onNext}>
      Continue <ArrowRight size={16} aria-hidden="true" />
    </Button>
  );
}

/* ---------- Who you are ---------- */

export function AccountStep({ onNext, onVerdict }: StepProps) {
  const store = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  const [username, setUsername] = useState('');
  const [alreadyIn] = useState(store.authUser !== null);
  const signedIn = store.authUser !== null;
  const name = store.authUser?.username ?? username;

  useEffect(() => {
    if (store.authError) onVerdict('bad');
  }, [store.authError, onVerdict]);

  useEffect(() => {
    if (!signedIn || alreadyIn) return undefined;
    onVerdict('good');
    const timer = window.setTimeout(onNext, 1500);
    return () => window.clearTimeout(timer);
  }, [alreadyIn, onNext, onVerdict, signedIn]);

  return (
    <div className="mx-auto max-w-86">
      <div className="mb-5 flex justify-center">
        <motion.span
          key={name.charAt(0)}
          className="relative"
          initial={reduceMotion ? false : { rotate: -16, scale: 0.8 }}
          animate={{ rotate: -4, scale: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 13 }}
        >
          <Stamp name={name || '?'} size={66} />
          {signedIn && !alreadyIn && (
            <span className="absolute -bottom-3 -right-4">
              <VerdictMark tone="good" size={34} />
            </span>
          )}
        </motion.span>
      </div>
      {signedIn ? (
        <div className="text-center">
          <h2 className="display text-[32px]">Hello, {name}.</h2>
          <p className="mt-2.5 text-[15px] text-ink-2">This stamp is how people will spot you.</p>
          {alreadyIn && (
            <div className="mt-6">
              <Continue onNext={onNext} />
            </div>
          )}
        </div>
      ) : (
        <>
          <AccountForm first="signup" onUsername={setUsername} />
          <Button kind="quiet" className="mt-1 w-full" onClick={onNext}>
            Look around first
          </Button>
        </>
      )}
    </div>
  );
}

/* ---------- Day or night ---------- */

const LOOKS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Day' },
  { value: 'dark', label: 'Night' },
  { value: 'system', label: 'Match system' },
];

function Half({ night }: { night: boolean }) {
  return (
    <span className={cn('relative block h-full flex-1 overflow-hidden', night ? 'bg-[#101a2b]' : 'bg-[#f6f9fc]')}>
      <span
        className={cn(
          'absolute left-1/2 top-4 h-7 w-7 -translate-x-1/2 rounded-full',
          night ? 'bg-[#eaf0f9] shadow-[inset_-7px_-3px_0_#9aabc6]' : 'bg-[#e0453b] shadow-[0_0_0_7px_#e0453b26]',
        )}
      />
      <span className={cn('absolute inset-x-0 bottom-0 h-7', night ? 'bg-[#1b2b48]' : 'bg-[#cfe0f6]')} />
      <span className="airmail absolute inset-x-0 bottom-7 h-1" />
    </span>
  );
}

export function LookStep({ onNext, onBack }: StepProps) {
  const store = useCourierStore();
  return (
    <>
      <Heading title="Day or night?">Courier changes as you choose. Settings can change it later.</Heading>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
        {LOOKS.map(({ value, label }, index) => {
          const chosen = store.theme === value;
          return (
            <motion.button
              key={value}
              type="button"
              role="radio"
              aria-checked={chosen}
              onClick={() => {
                store.setTheme(value);
                play('step', index + 1);
              }}
              whileHover={{ y: -4 }}
              whileTap={{ scale: 0.96 }}
              className={cn(
                'overflow-hidden rounded-[14px] bg-raised pb-2.5 text-[13px] font-semibold transition-shadow',
                chosen ? 'shadow-[0_0_0_2.5px_var(--blue),var(--shadow-1)]' : 'shadow-[0_0_0_1px_var(--line)]',
              )}
            >
              <span className="mb-2.5 flex h-24">
                {value !== 'dark' && <Half night={false} />}
                {value !== 'light' && <Half night />}
              </span>
              {label}
            </motion.button>
          );
        })}
      </div>
      <Nav onBack={onBack}>
        <Continue onNext={onNext} />
      </Nav>
    </>
  );
}

/* ---------- Where the pill lives ---------- */

/** The desk to draw, and what to say about it. */
export function deskFor(shell: Shell): { desk: Desk; place: string } {
  const { style } = shell.pill;
  if (style === 'notch') return { desk: 'notch', place: 'inside your notch' };
  if (style === 'glass') return { desk: 'glass', place: 'just under your menu bar' };
  if (style === 'taskbar' || shell.os === 'windows') return { desk: 'taskbar', place: 'on your taskbar' };
  return { desk: 'island', place: 'at the top of your screen' };
}

export function PillStep({ onNext, onBack }: StepProps) {
  const store = useCourierStore();
  const shell = useShell();
  const [launch, setLaunch] = useState<boolean | null>(null);
  const { desk, place } = deskFor(shell);

  useEffect(() => {
    void getLaunchAtLogin()
      .then(setLaunch)
      .catch(() => setLaunch(null));
  }, []);

  return (
    <>
      <Heading title="This is your pill.">
        {shell.window === 'browser'
          ? `Here it floats at the top of the page. In the desktop app it sits ${place}.`
          : `It sits ${place}. Drop a file on it from any app.`}
      </Heading>
      <PillScene desk={desk} />
      <div className="mt-5 divide-y divide-line">
        {launch !== null && (
          <Row label="Open at login">
            <Switch
              label="Open at login"
              checked={launch}
              onChange={(on) => {
                setLaunch(on);
                setLaunchAtLogin(on).catch(() => setLaunch(!on));
              }}
            />
          </Row>
        )}
        <Row label="Tell me when a file arrives">
          <Switch
            label="Notifications"
            checked={store.notificationsEnabled}
            onChange={store.setNotificationsEnabled}
          />
        </Row>
        <Row label="Play sounds">
          <Switch label="Sounds" checked={store.soundsEnabled} onChange={store.setSoundsEnabled} />
        </Row>
      </div>
      <Nav onBack={onBack}>
        <Continue onNext={onNext} />
      </Nav>
    </>
  );
}

/* ---------- One for practice ---------- */

export function PracticeStep({ onNext, onBack, onVerdict }: StepProps) {
  const reduceMotion = useReducedMotionConfig();
  const [state, setState] = useState<'ready' | 'missed' | 'sent'>('ready');
  const [flight, setFlight] = useState({ x: 0, y: 0 });
  const envelope = useRef<HTMLButtonElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const origin = useRef({ x: 0, y: 0 });
  const dragged = useRef(false);
  const [over, setOver] = useState(false);

  // Measured before any drag, because a transform moves the reported box.
  const measure = () => {
    const from = envelope.current?.getBoundingClientRect();
    if (from) origin.current = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  };
  const hits = (x: number, y: number) => {
    const box = target.current?.getBoundingClientRect();
    return !!box && x > box.left - 28 && x < box.right + 28 && y > box.top - 28 && y < box.bottom + 28;
  };
  const deliver = () => {
    const box = target.current?.getBoundingClientRect();
    if (box) setFlight({ x: box.x + box.width / 2 - origin.current.x, y: box.y + box.height / 2 - origin.current.y });
    setOver(false);
    setState('sent');
    play('send');
    window.setTimeout(() => {
      play('success');
      onVerdict('good');
    }, reduceMotion ? 0 : 330);
  };

  const sent = state === 'sent';
  return (
    <>
      <Heading title={sent ? 'Delivered.' : 'Send one for practice.'}>
        {sent
          ? 'Green means it arrived. Red means it did not, and Courier says why.'
          : 'Drag the envelope onto Maya, or just press it.'}
      </Heading>
      <div className="relative flex h-46 items-center justify-between px-6 sm:px-10">
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 400 184" fill="none" aria-hidden="true">
          <path
            className={sent ? undefined : 'flow'}
            d="M84 96 Q200 -24 316 88"
            stroke={sent ? 'var(--ok)' : state === 'missed' ? 'var(--red)' : 'var(--ink-2)'}
            strokeWidth={sent ? 3 : 2}
            strokeDasharray={sent ? undefined : '3 9'}
            strokeLinecap="round"
            style={{ transition: 'stroke 0.3s' }}
          />
        </svg>
        <motion.button
          ref={envelope}
          type="button"
          aria-label="Send the practice envelope to Maya"
          disabled={sent}
          drag={!sent}
          dragSnapToOrigin={!sent}
          dragMomentum={false}
          whileHover={{ scale: 1.07, rotate: -3 }}
          whileDrag={{ scale: 1.15, rotate: 6, zIndex: 10 }}
          animate={
            sent
              ? { x: flight.x, y: flight.y, scale: 0.35, opacity: 0, rotate: 14 }
              : state === 'missed' && !reduceMotion
                ? { rotate: [0, -9, 8, -5, 0] }
                : { rotate: 0 }
          }
          transition={sent ? { duration: reduceMotion ? 0 : 0.36, ease: [0.5, 0, 0.8, 0.6] } : { duration: 0.4 }}
          onPointerDown={() => {
            measure();
            dragged.current = false;
            setState('ready');
          }}
          onDragStart={() => {
            dragged.current = true;
          }}
          onDrag={(_, info) => setOver(hits(info.point.x - window.scrollX, info.point.y - window.scrollY))}
          onDragEnd={(_, info) => {
            if (hits(info.point.x - window.scrollX, info.point.y - window.scrollY)) {
              deliver();
              return;
            }
            setOver(false);
            setState('missed');
            play('failure');
            onVerdict('bad');
          }}
          onClick={() => {
            if (dragged.current) return;
            measure();
            deliver();
          }}
          className="stamp-shadow relative touch-none rounded-md"
        >
          <Envelope width={92} />
        </motion.button>
        <motion.span
          ref={target}
          className="relative flex flex-col items-center gap-1.5"
          animate={sent && !reduceMotion ? { scale: [1, 0.9, 1.12, 1], rotate: [0, 3, -4, 0] } : { scale: over ? 1.18 : 1 }}
          transition={sent ? { duration: 0.5, delay: 0.28 } : { type: 'spring', stiffness: 460, damping: 18 }}
        >
          <Stamp name="maya" size={72} />
          <span className="text-[13px] font-semibold">Maya</span>
          {sent && (
            <span className="absolute -left-12 -top-9 text-ok">
              <Postmark word="DELIVERED" size={92} />
            </span>
          )}
        </motion.span>
      </div>
      <p role="status" className="min-h-6 text-center text-[14px] font-semibold text-red">
        {state === 'missed' && 'That one missed. Let go on top of Maya.'}
      </p>
      <Nav onBack={onBack}>
        <Button kind={sent ? 'primary' : 'plain'} className="px-6" onClick={onNext}>
          {sent ? 'Start using Courier' : 'Skip practice'}
        </Button>
      </Nav>
    </>
  );
}
