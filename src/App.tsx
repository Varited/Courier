import { MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { FloatingPill } from './components/pill/FloatingPill';
import { windowPadding } from './components/pill/geometry';
import { Welcome } from './components/welcome/Welcome';
import { cn } from './lib/cn';
import { setPillClickThrough } from './lib/platform';
import { useFileDrag } from './lib/useFileDrag';
import { ShellProvider, useShell, useShellSource } from './lib/useShell';
import { CourierProvider, useCourierStore } from './state/courier-store';

/** The pill drops in from the edge it hangs on, once. */
function PillArrival({ children }: { children: React.ReactNode }) {
  const { pill } = useShell();
  const from = pill.anchor === 'bottom' ? 40 : -40;
  return (
    <motion.div
      initial={{ y: from, scale: 0.6, opacity: 0 }}
      animate={{ y: 0, scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 360, damping: 20 }}
    >
      {children}
    </motion.div>
  );
}

function PillWindow() {
  const { pill } = useShell();
  // No pill until the welcome has introduced it.
  const { isNew } = useCourierStore();
  useEffect(() => {
    void setPillClickThrough(isNew).catch(() => undefined);
  }, [isNew]);
  if (isNew) return null;
  return (
    <div
      className={cn(
        'flex h-full overflow-hidden',
        pill.anchor === 'bottom' ? 'items-end' : 'items-start',
        { left: 'justify-start', center: 'justify-center', right: 'justify-end' }[pill.side],
      )}
      style={windowPadding(pill)}
    >
      <PillArrival>
        <FloatingPill />
      </PillArrival>
    </div>
  );
}

function Browser() {
  const { pill } = useShell();
  const docked = pill.style === 'taskbar';
  return (
    <>
      <AppShell />
      {docked && <div aria-hidden="true" className="fixed inset-x-0 bottom-0 z-30 h-12 bg-[#0d1626]" />}
      <div
        className={cn(
          'pointer-events-none fixed inset-x-0 z-40 flex justify-center',
          docked ? 'bottom-1.5' : pill.style === 'notch' ? 'top-0' : 'top-1',
        )}
      >
        <div className="pointer-events-auto">
          <PillArrival>
            <FloatingPill />
          </PillArrival>
        </div>
      </div>
    </>
  );
}

function Windows() {
  const shell = useShell();
  const { welcoming } = useCourierStore();
  // The app is already there while the welcome folds away on top of it.
  const [leaving, setLeaving] = useState(false);
  const onLeaving = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    if (!welcoming) setLeaving(false);
  }, [welcoming]);
  const showing = !welcoming || leaving;
  useEffect(() => {
    if (showing) delete document.documentElement.dataset.dawn;
  }, [showing]);
  useFileDrag();
  if (shell.window === 'pill') return <PillWindow />;
  return (
    <>
      {showing && (shell.window === 'main' ? <AppShell /> : <Browser />)}
      {welcoming && <Welcome onLeaving={onLeaving} />}
    </>
  );
}

export default function App() {
  const shell = useShellSource();
  if (!shell) return null;
  return (
    <ShellProvider value={shell}>
      <MotionConfig reducedMotion="user">
        <CourierProvider>
          <Windows />
        </CourierProvider>
      </MotionConfig>
    </ShellProvider>
  );
}
