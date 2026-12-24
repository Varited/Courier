import { useEffect, useState } from 'react';
import { listenMaximized, windowAction } from '../lib/platform';

const PATHS = {
  minimize: 'M2 6h8',
  maximize: 'M2.5 2.5h7v7h-7z',
  restore: 'M4 4V2.5h5.5V8H8M2.5 4H8v5.5H2.5z',
  close: 'M2.5 2.5l7 7m0-7l-7 7',
};

/** Title bar buttons for Windows and Linux, where the window has no frame. */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenMaximized((now) => {
      document.documentElement.toggleAttribute('data-maximized', now);
      if (active) setMaximized(now);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const buttons = [
    ['minimize', 'Minimize', PATHS.minimize],
    ['maximize', maximized ? 'Restore' : 'Maximize', maximized ? PATHS.restore : PATHS.maximize],
    ['close', 'Close', PATHS.close],
  ] as const;
  return (
    <div className="-mr-1.5 ml-1 flex items-center">
      {buttons.map(([action, label, path]) => (
        <button
          key={action}
          type="button"
          aria-label={label}
          onClick={() => void windowAction(action)}
          className={`flex h-8 w-9 items-center justify-center rounded-[9px] text-ink-2 transition-colors ${
            action === 'close' ? 'hover:bg-red hover:text-sheet' : 'hover:bg-hover hover:text-ink'
          }`}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ))}
    </div>
  );
}
