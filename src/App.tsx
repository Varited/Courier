import { useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { FloatingPill } from './components/FloatingPill';
import { getShellWindow, type ShellWindow } from './lib/platform';
import { CourierProvider } from './state/courier-store';

function BrowserPreview() {
  return (
    <div className="relative h-screen overflow-hidden bg-[#05060a] text-[var(--text)]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(228,176,106,0.12),_transparent_32%),radial-gradient(circle_at_80%_20%,_rgba(121,224,194,0.1),_transparent_28%)]" />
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
    });
  }, []);

  if (shell === 'pill') {
    return (
      <div className="flex h-screen items-start justify-center bg-transparent p-2">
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
