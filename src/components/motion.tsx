import { motion, useReducedMotion } from 'motion/react';
import { useState, type CSSProperties, type ReactNode } from 'react';

export function AuroraBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="aurora-layer" />
      <div className="grain" />
    </div>
  );
}

export function BorderBeam({ active = true }: { active?: boolean }) {
  const reduceMotion = useReducedMotion();
  if (!active || reduceMotion) return null;
  return <span className="border-beam" aria-hidden="true" />;
}

export function SpotlightCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const [spot, setSpot] = useState({ x: 50, y: 0, opacity: 0 });

  return (
    <div
      className={`relative overflow-hidden rounded-3xl glass ${className}`}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setSpot({
          x: ((event.clientX - rect.left) / rect.width) * 100,
          y: ((event.clientY - rect.top) / rect.height) * 100,
          opacity: 1,
        });
      }}
      onMouseLeave={() => setSpot((current) => ({ ...current, opacity: 0 }))}
    >
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={
          {
            opacity: spot.opacity,
            background: `radial-gradient(420px circle at ${spot.x}% ${spot.y}%, rgba(228,176,106,0.16), transparent 42%)`,
          } as CSSProperties
        }
      />
      <div className="relative">{children}</div>
    </div>
  );
}

export function FadeIn({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
