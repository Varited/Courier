/*
 * An odometer for whole numbers.
 * Adapted from Motion Primitives (MIT) — https://motion-primitives.com/docs/sliding-number
 * Positions digits in `em` rather than measuring each one, so ten live
 * transfers do not mean a hundred resize observers.
 */
import { motion, useSpring, useTransform, type MotionValue } from 'motion/react';
import { useEffect } from 'react';

const SPRING = { stiffness: 700, damping: 40, mass: 0.3 };

function Glyph({ value, digit }: { value: MotionValue<number>; digit: number }) {
  const y = useTransform(value, (latest) => {
    let offset = (10 + digit - (((latest % 10) + 10) % 10)) % 10;
    if (offset > 5) offset -= 10;
    return `${offset}em`;
  });
  return (
    <motion.span style={{ y }} className="absolute inset-0 text-center">
      {digit}
    </motion.span>
  );
}

function Digit({ value, place }: { value: number; place: number }) {
  // Tracks the running total, not the digit, so 9 → 10 rolls forwards.
  const target = Math.floor(value / place);
  const spring = useSpring(target, SPRING);
  useEffect(() => {
    spring.set(target);
  }, [spring, target]);
  return (
    <span className="relative inline-block h-[1em] w-[0.64em] overflow-hidden leading-none">
      {Array.from({ length: 10 }, (_, digit) => (
        <Glyph key={digit} value={spring} digit={digit} />
      ))}
    </span>
  );
}

export function SlidingNumber({ value, className }: { value: number; className?: string }) {
  const digits = String(Math.max(0, Math.floor(value))).length;
  return (
    <span className={className}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="num inline-flex leading-none">
        {Array.from({ length: digits }, (_, index) => {
          const place = 10 ** (digits - index - 1);
          return <Digit key={place} value={value} place={place} />;
        })}
      </span>
    </span>
  );
}
