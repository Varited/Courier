import { useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { FloatingPill } from './components/FloatingPill';
import { getShellWindow, type ShellWindow } from './lib/platform';
import { CourierProvider } from './state/courier-store';

function BrowserPreview() {
  return (
    <div className="relative h-screen overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(62,207,142,0.12),_transparent_34%),radial-gradient(circle_at_80%_10%,_rgba(255,255,255,0.06),_transparent_28%)]" />
      <div className="relative mx-auto flex h-screen max-w-[1280px] flex-col px-4 py-4">
        <div className="mb-3 flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Courier web preview · drag a file onto the pill</span>
          <span>Windows, macOS, and Linux ready</span>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-[32px] border border-white/10 shadow-[0_40px_120px_rgba(0,0,0,0.45)]">
          <AppShell compact />
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
            <div className="pointer-events-auto w-full max-w-[372px]">
              <FloatingPill framed />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShellRouter() {
  const [shell, setShell] = useState<ShellWindow>('browser');

  useEffect(() => {
    void getShellWindow().then((next) => {
      setShell(next);
      document.documentElement.classList.toggle('shell-pill', next === 'pill');
      document.documentElement.classList.toggle('shell-main', next === 'main');
    });
  }, []);

  if (shell === 'pill') {
    return (
      <div className="flex h-screen items-start justify-center bg-transparent">
        <FloatingPill framed />
      </div>
    );
  }

  if (shell === 'main') {
    return <AppShell nativeTitlebar />;
  }

  return <BrowserPreview />;
}

export default function App() {
  return (
    <CourierProvider>
      <ShellRouter />
    </CourierProvider>
  );
}
