/*
 * Letters that glide to their new place when a label changes.
 * Adapted from Motion Primitives (MIT) — https://motion-primitives.com/docs/text-morph
 */
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react';
import { useId, useMemo } from 'react';

const SPRING = { type: 'spring', stiffness: 280, damping: 24, mass: 0.3 } as const;

export function TextMorph({ children, className }: { children: string; className?: string }) {
  const id = useId();
  const reduceMotion = useReducedMotionConfig();
  const letters = useMemo(() => {
    const seen: Record<string, number> = {};
    return Array.from(children).map((char) => {
      const key = char.toLowerCase();
      seen[key] = (seen[key] ?? 0) + 1;
      return { id: `${id}-${key}${seen[key]}`, label: char === ' ' ? '\u00A0' : char };
    });
  }, [children, id]);

  if (reduceMotion) return <span className={className}>{children}</span>;

  return (
    <span className={className}>
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">
        <AnimatePresence mode="popLayout" initial={false}>
          {letters.map((letter) => (
            <motion.span
              key={letter.id}
              layoutId={letter.id}
              className="inline-block"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={SPRING}
            >
              {letter.label}
            </motion.span>
          ))}
        </AnimatePresence>
      </span>
    </span>
  );
}
