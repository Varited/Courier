import { MotionConfig } from 'motion/react';
import { AppShell } from './components/AppShell';
import { FloatingPill } from './components/pill/FloatingPill';
import { WINDOW_MARGIN } from './components/pill/geometry';
import { cn } from './lib/cn';
import { useFileDrag } from './lib/useFileDrag';
import { ShellProvider, useShell, useShellSource } from './lib/useShell';
import { CourierProvider } from './state/courier-store';

function PillWindow() {
  const { pill } = useShell();
  const notched = pill.style === 'notch';
  return (
    <div
      className={cn(
        'flex h-full overflow-hidden',
        pill.anchor === 'bottom' ? 'items-end' : 'items-start',
        { left: 'justify-start', center: 'justify-center', right: 'justify-end' }[pill.side],
      )}
      style={{ padding: notched ? 0 : WINDOW_MARGIN }}
    >
      <FloatingPill />
    </div>
  );
}

function Browser() {
  const { pill } = useShell();
  return (
    <>
      <AppShell />
      <div
        className={cn(
          'pointer-events-none fixed inset-x-0 z-40 flex justify-center',
          pill.style === 'notch' ? 'top-0' : 'top-1',
        )}
      >
        <div className="pointer-events-auto">
          <FloatingPill />
        </div>
      </div>
    </>
  );
}

function Windows() {
  const shell = useShell();
  useFileDrag();
  if (shell.window === 'pill') return <PillWindow />;
  if (shell.window === 'main') return <AppShell />;
  return <Browser />;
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
