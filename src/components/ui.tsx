import { Mailbox, MoveRight, Waypoints } from 'lucide-react';
import { motion, useReducedMotionConfig } from 'motion/react';
import { useCallback, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import type { SelectedFile, TransferItem } from '../lib/model';
import type { TransferRoute } from '../lib/transfer/types';

/* ---------- Buttons ---------- */

type ButtonKind = 'primary' | 'plain' | 'quiet';

const BUTTON: Record<ButtonKind, string> = {
  primary: 'bg-blue text-on-blue font-semibold hover:brightness-110',
  plain: 'bg-raised text-ink font-medium shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover',
  quiet: 'text-ink-2 font-medium hover:text-ink hover:bg-hover',
};

export function Button({
  kind = 'plain',
  small = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; small?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] transition-[background-color,color,filter,transform] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45',
        small ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm',
        BUTTON[kind],
        className,
      )}
    />
  );
}

/* ---------- People are stamps ---------- */

const INKS = ['#b93a2c', '#1f56b0', '#0d6c53', '#7a4a1c', '#2a3a66', '#7b2f5b'];

function hash(value: string): number {
  let total = 7;
  for (const char of value) total = (total * 31 + char.charCodeAt(0)) >>> 0;
  return total;
}

/** A perforated stamp with someone's initial. Same name, same stamp. */
export function Stamp({
  name,
  size = 40,
  dimmed = false,
}: {
  name: string;
  size?: number;
  dimmed?: boolean;
}) {
  const seed = hash(name);
  const ink = INKS[seed % INKS.length];
  const cx = 20 + (seed % 60);
  return (
    <span
      aria-hidden="true"
      className={cn('stamp-shadow inline-block shrink-0 transition-opacity', dimmed && 'opacity-55 saturate-50')}
    >
      <span
        className="stamp block"
        style={{ width: size, height: size * 1.16, '--r': `${Math.max(1.6, size / 17)}px` } as React.CSSProperties}
      >
        <span
          className="flex h-full w-full items-center justify-center font-bold text-white [font-stretch:120%]"
          style={{
            fontSize: size * 0.44,
            backgroundColor: ink,
            backgroundImage: `repeating-radial-gradient(circle at ${cx}% 115%, rgba(255,255,255,.17) 0 1px, transparent 1px ${Math.max(3, size / 14)}px)`,
          }}
        >
          {name.charAt(0).toUpperCase()}
        </span>
      </span>
    </span>
  );
}

export function OnlineDot({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        online ? 'bg-ok' : 'shadow-[inset_0_0_0_1.5px_var(--ink-2)]',
        className,
      )}
    />
  );
}

/* ---------- Files are envelopes ---------- */

export function Envelope({ width = 44, open = false }: { width?: number; open?: boolean }) {
  const id = useId();
  return (
    <svg width={width} height={(width * 30) / 44} viewBox="0 0 44 30" fill="none" aria-hidden="true">
      <defs>
        <pattern id={id} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="skewX(-28)">
          <rect width="14" height="14" fill="#fff" />
          <rect width="3.5" height="14" fill="#e0453b" />
          <rect x="7" width="3.5" height="14" fill="#2f63d8" />
        </pattern>
      </defs>
      <rect width="44" height="30" rx="3" fill={`url(#${id})`} />
      <rect x="3" y="3" width="38" height="24" rx="1" fill="#fdfcf8" />
      <motion.path
        initial={false}
        animate={{ d: open ? 'M3.5 4 L22 4.5 L40.5 4' : 'M3.5 4 L22 17 L40.5 4' }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        stroke="#8c9ab0"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FileSummary({ name, detail }: { name: string; detail: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-semibold">{name}</span>
      <span className="block truncate text-[13px] text-ink-2">{detail}</span>
    </span>
  );
}

/* ---------- Progress is the envelope edge ---------- */

export function percentOf(item: Pick<TransferItem, 'bytesTransferred' | 'fileSize'>): number {
  if (item.fileSize <= 0) return 0;
  return Math.min(100, Math.round((item.bytesTransferred / item.fileSize) * 100));
}

export function AirmailProgress({ percent, label }: { percent: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative h-3 overflow-hidden rounded-full bg-hover shadow-[inset_0_0_0_1px_var(--line)]"
    >
      <motion.div
        className="absolute inset-y-0 left-0 overflow-hidden rounded-full"
        initial={false}
        animate={{ width: `${percent}%` }}
        transition={{ type: 'spring', stiffness: 160, damping: 26 }}
      >
        <div className="airmail airmail-run" />
      </motion.div>
    </div>
  );
}

/* ---------- Delivered is a postmark ---------- */

const ROUTES = {
  direct: { label: 'Direct', Icon: MoveRight, title: 'Straight from one computer to the other' },
  relay: { label: 'Relay', Icon: Waypoints, title: 'Through a relay server, which cannot read it' },
  offline: { label: 'Offline', Icon: Mailbox, title: 'Sealed on the server until they are back' },
} as const;

/** Which way a file travels. */
export function RouteTag({ route }: { route: TransferRoute }) {
  const { label, Icon, title } = ROUTES[route];
  return (
    <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-ink-2" title={title}>
      <Icon size={14} aria-hidden="true" />
      <span className="sr-only">Route: </span>
      {label}
    </span>
  );
}

export function Postmark({ word, size = 92 }: { word: string; size?: number }) {
  const id = useId();
  const reduceMotion = useReducedMotionConfig();
  const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <motion.svg
      width={size * 1.5}
      height={size}
      viewBox="0 0 150 100"
      fill="none"
      aria-hidden="true"
      initial={reduceMotion ? false : { scale: 2.1, opacity: 0, rotate: -24 }}
      animate={{ scale: 1, opacity: 1, rotate: -9 }}
      transition={{ type: 'spring', stiffness: 520, damping: 24, mass: 0.7 }}
    >
      <defs>
        <path id={id} d="M50 50 m-34 0 a34 34 0 1 1 68 0 a34 34 0 1 1 -68 0" />
      </defs>
      <g stroke="currentColor" strokeWidth="2.4">
        <circle cx="50" cy="50" r="46" />
        <circle cx="50" cy="50" r="27" strokeWidth="1.6" />
        {[28, 40, 52, 64, 76].map((y) => (
          <path
            key={y}
            strokeLinecap="round"
            d={`M${99 - Math.abs(52 - y) * 0.16} ${y} q6 -5 12 0 t12 0 t12 0 t10 0`}
          />
        ))}
      </g>
      <text fill="currentColor" fontSize="12.5" fontWeight="700" letterSpacing="1.6">
        <textPath href={`#${id}`} startOffset="25%" textAnchor="middle">
          {word}
        </textPath>
      </text>
      <text x="50" y="54" fill="currentColor" fontSize="11" fontWeight="700" textAnchor="middle" className="num">
        {time}
      </text>
    </motion.svg>
  );
}

/* ---------- Choosing from disk ---------- */

/** A hidden file input plus a function that opens it. */
export function useFilePicker(onPick: (file: SelectedFile) => void) {
  const input = useRef<HTMLInputElement>(null);
  const open = useCallback(() => input.current?.click(), []);
  const element = (
    <input
      ref={input}
      type="file"
      hidden
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onPick({ name: file.name, size: file.size, file });
        event.target.value = '';
      }}
    />
  );
  return { open, element };
}

/* ---------- Settings rows ---------- */

export function Row({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
      <div>
        <p className="font-medium">{label}</p>
        {detail && <p className="text-[13px] text-ink-2">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex h-6.5 w-11 items-center rounded-full p-0.5 transition-colors duration-200',
        checked ? 'justify-end bg-blue' : 'justify-start bg-ink-2/45',
      )}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
        className="h-5.5 w-5.5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)]"
      />
    </button>
  );
}

/* ---------- Good and bad news ---------- */

/** A tick or a cross that draws itself. The shape says it as well as the colour. */
export function VerdictMark({ tone, size = 40 }: { tone: 'good' | 'bad'; size?: number }) {
  const reduceMotion = useReducedMotionConfig();
  const draw = (delay: number) => ({
    initial: reduceMotion ? false : { pathLength: 0, opacity: 0 },
    animate: { pathLength: 1, opacity: 1 },
    transition: { pathLength: { delay, duration: 0.26, ease: 'easeOut' }, opacity: { delay, duration: 0.01 } },
  } as const);
  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', tone === 'good' ? 'text-ok' : 'text-red')}
      initial={reduceMotion ? false : { scale: 0.3, rotate: tone === 'good' ? -40 : 25 }}
      animate={{ scale: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 460, damping: 17 }}
    >
      <circle cx="20" cy="20" r="18" fill="currentColor" />
      <g stroke="var(--verdict-ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        {tone === 'good' ? (
          <motion.path d="M12 20.8 L17.6 26.4 L28.4 14.6" {...draw(0.14)} />
        ) : (
          <>
            <motion.path d="M14 14 L26 26" {...draw(0.12)} />
            <motion.path d="M26 14 L14 26" {...draw(0.26)} />
          </>
        )}
      </g>
    </motion.svg>
  );
}
