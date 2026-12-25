import { motion, useReducedMotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { cn } from '../../lib/cn';
import { CourierMark } from '../CourierMark';
import { Envelope, Stamp, VerdictMark } from '../ui';

export type Desk = 'notch' | 'glass' | 'taskbar' | 'island';

const BEATS = ['rest', 'open', 'sent', 'rest'] as const;

/** A desk in miniature, with the pill doing what it does all day. */
export function PillScene({ desk }: { desk: Desk }) {
  const reduceMotion = useReducedMotionConfig();
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = window.setTimeout(() => setBeat((now) => (now + 1) % BEATS.length), beat % 3 === 0 ? 1100 : 1700);
    return () => window.clearTimeout(timer);
  }, [beat, reduceMotion]);

  const state = BEATS[beat];
  const open = state !== 'rest';
  const bottom = desk === 'taskbar';
  const size = open ? { width: 168, height: 74 } : { width: desk === 'notch' ? 108 : 72, height: 20 };

  return (
    <div
      aria-hidden="true"
      className="desk relative mx-auto h-47 w-full max-w-80 overflow-hidden rounded-[14px] shadow-[inset_0_0_0_1px_var(--line),var(--shadow-1)]"
    >
      {!bottom && (
        <div className="absolute inset-x-0 top-0 flex h-5 items-center gap-2 bg-black/25 px-2.5">
          {desk === 'island' ? (
            <span className="ml-auto h-1.5 w-5 rounded-full bg-white/70" />
          ) : (
            [8, 14, 11, 13].map((width, i) => (
              <span key={i} className="h-1.5 rounded-full bg-white/70" style={{ width }} />
            ))
          )}
        </div>
      )}
      {bottom && (
        <div className="absolute inset-x-0 bottom-0 flex h-8 items-center justify-center gap-1.5 bg-[#0d1626]/85">
          {['#5b8dff', '#f4f7fc', '#ff6055', '#62dca8'].map((color) => (
            <span key={color} className="h-3.5 w-3.5 rounded-[4px]" style={{ background: color }} />
          ))}
          <span className="absolute right-2.5 h-1.5 w-6 rounded-full bg-white/70" />
        </div>
      )}
      <motion.div
        className={cn(
          'pill absolute overflow-hidden',
          desk === 'glass' ? 'bg-white/30 shadow-[inset_0_1px_1px_#fff9] backdrop-blur-md' : 'bg-[#060a13]',
          state === 'sent' && 'shadow-[0_0_0_1.5px_var(--ok),0_0_22px_var(--ok)]',
        )}
        style={
          bottom
            ? { bottom: 6, right: 42 }
            : { top: desk === 'notch' ? 0 : 25, left: '50%', translateX: '-50%' }
        }
        initial={false}
        animate={{
          ...size,
          borderBottomLeftRadius: open ? 16 : 10,
          borderBottomRightRadius: open ? 16 : 10,
          borderTopLeftRadius: desk === 'notch' ? 0 : open ? 16 : 10,
          borderTopRightRadius: desk === 'notch' ? 0 : open ? 16 : 10,
        }}
        transition={{ type: 'spring', stiffness: 380, damping: 27 }}
      >
        <span
          className={cn('absolute inset-x-2.5 flex h-5 items-center justify-between', bottom ? 'bottom-0' : 'top-0')}
        >
          <CourierMark size={17} />
          <span className="h-1.5 w-1.5 rounded-full bg-ok" />
        </span>
        <motion.span
          className={cn('absolute left-3 flex w-36 items-center justify-between', bottom ? 'top-3' : 'bottom-3')}
          animate={{ opacity: open ? 1 : 0 }}
          transition={{ duration: 0.2 }}
        >
          {state === 'sent' ? <VerdictMark tone="good" size={28} /> : <Envelope width={36} />}
          <span className="mx-2 h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
            <motion.span
              className={cn('block h-full rounded-full', state === 'sent' ? 'bg-ok' : 'bg-blue')}
              animate={{ width: state === 'rest' ? '0%' : '100%' }}
              transition={{ duration: state === 'open' ? 1.6 : 0 }}
            />
          </span>
          <Stamp name="maya" size={24} />
        </motion.span>
      </motion.div>
    </div>
  );
}
