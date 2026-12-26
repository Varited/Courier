import { MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { FloatingPill } from './components/pill/FloatingPill';
import { windowPadding } from './components/pill/geometry';
import { Welcome } from './components/welcome/Welcome';
import { cn } from './lib/cn';
import {
  closeWelcomeWindow,
  listenWelcomeClosed,
  openWelcomeWindow,
  setPillClickThrough,
  showPillWindow,
  toggleMainWindow,
} from './lib/platform';
import { useFileDrag } from './lib/useFileDrag';
import { ShellProvider, useShell, useShellSource } from './lib/useShell';
import { CourierProvider, useCourierStore } from './state/courier-store';

/** The pill lands with a squash, as if it had just been let go. Once. */
function PillArrival({ children }: { children: React.ReactNode }) {
  const { pill } = useShell();
  // A taskbar pill has no spare room around it to spread into.
  const spread = pill.style === 'taskbar' ? 1.08 : 1.2;
  return (
    <motion.div
      initial={{ scaleX: spread, scaleY: 0.7, opacity: 0 }}
      animate={{ scaleX: 1, scaleY: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 420, damping: 13, opacity: { duration: 0.08 } }}
    >
      {children}
    </motion.div>
  );
}

function PillWindow() {
  const { pill, seeThrough } = useShell();
  // No pill until the welcome has introduced it.
  const { isNew, finishWelcome } = useCourierStore();
  useEffect(() => {
    // Empty, it would be a black box where windows cannot be see-through.
    if (isNew && !seeThrough) return;
    // In this order: on Linux a window that was never shown cannot be told
    // anything about the pointer, and trying brings the whole app down.
    void showPillWindow()
      .then(() => setPillClickThrough(isNew))
      .catch(() => undefined);
  }, [isNew, seeThrough]);
  // This window is always there, so it is the one to start the welcome, and to
  // notice if that was closed before its end.
  useEffect(() => {
    if (!isNew) return undefined;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenWelcomeClosed(finishWelcome).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    openWelcomeWindow().catch((err) => {
      console.warn('[courier] could not open the welcome', err);
      finishWelcome();
      void toggleMainWindow().catch(() => undefined);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [finishWelcome, isNew]);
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

function Browser({ landed }: { landed: boolean }) {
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
          {landed && (
            <PillArrival>
              <FloatingPill />
            </PillArrival>
          )}
        </div>
      </div>
    </>
  );
}

function MobileApp({ landed }: { landed: boolean }) {
  const { authUser, pillMode, setPillMode } = useCourierStore();
  return (
    <>
      <AppShell />
      {authUser && landed && (
        <>
          {pillMode !== 'idle' && (
            <button
              type="button"
              aria-label="Close quick panel"
              className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px]"
              onClick={() => setPillMode('idle')}
            />
          )}
          <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
            <div className="pointer-events-auto">
              <PillArrival>
                <FloatingPill />
              </PillArrival>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** In a browser or on mobile the welcome covers the page, and the page is under it as it goes. */
function Page({ mobile = false }: { mobile?: boolean }) {
  const { welcoming } = useCourierStore();
  const [stage, setStage] = useState<'welcome' | 'leaving' | 'landed'>(welcoming ? 'welcome' : 'landed');
  const [was, setWas] = useState(welcoming);
  // Each showing is a new one, even if the last is still letting its paper fall.
  const [run, setRun] = useState(0);
  const [doneRun, setDoneRun] = useState(welcoming ? -1 : 0);
  if (was !== welcoming) {
    setWas(welcoming);
    if (welcoming) {
      setRun(run + 1);
      setStage('welcome');
    }
  }
  const showing = stage !== 'welcome';
  useEffect(() => {
    if (showing) delete document.documentElement.dataset.dawn;
  }, [showing]);
  const onLeaving = useCallback(() => setStage('leaving'), []);
  const onLanded = useCallback(() => setStage('landed'), []);
  const onDone = useCallback(() => setDoneRun(run), [run]);
  return (
    <>
      {showing && (mobile ? <MobileApp landed={stage === 'landed'} /> : <Browser landed={stage === 'landed'} />)}
      {doneRun < run && <Welcome key={run} onLeaving={onLeaving} onLanded={onLanded} onDone={onDone} />}
    </>
  );
}

const closeWelcome = () => void closeWelcomeWindow().catch(() => undefined);

function Windows() {
  const shell = useShell();
  useFileDrag();
  if (shell.window === 'pill') return <PillWindow />;
  if (shell.window === 'main') return <AppShell />;
  if (shell.window === 'welcome') return <Welcome onDone={closeWelcome} />;
  if (shell.window === 'mobile') return <Page mobile />;
  return <Page />;
}

/** Follows the system on animations, unless Settings says to play them all. */
function Motion({ children }: { children: React.ReactNode }) {
  const { alwaysAnimate } = useCourierStore();
  useEffect(() => {
    document.documentElement.toggleAttribute('data-animate', alwaysAnimate);
  }, [alwaysAnimate]);
  return <MotionConfig reducedMotion={alwaysAnimate ? 'never' : 'user'}>{children}</MotionConfig>;
}

export default function App() {
  const shell = useShellSource();
  if (!shell) return null;
  return (
    <ShellProvider value={shell}>
      <CourierProvider>
        <Motion>
          <Windows />
        </Motion>
      </CourierProvider>
    </ShellProvider>
  );
}
