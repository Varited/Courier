import { createContext, useContext, useEffect, useState } from 'react';
import {
  browserShellInfo,
  getShellInfo,
  getShellWindow,
  isTauriRuntime,
  listenShellInfo,
  type ShellInfo,
  type ShellWindow,
} from './platform';

export interface Shell extends ShellInfo {
  window: ShellWindow;
}

const ShellContext = createContext<Shell>({ window: 'browser', ...browserShellInfo() });

export const ShellProvider = ShellContext.Provider;
export const useShell = () => useContext(ShellContext);

/** Resolves which window this is and what the OS gives it. Null while asking. */
export function useShellSource(): Shell | null {
  const [shell, setShell] = useState<Shell | null>(() =>
    isTauriRuntime() ? null : { window: 'browser', ...browserShellInfo() },
  );

  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    let active = true;
    let unlisten: (() => void) | undefined;
    void (async () => {
      const [window, info] = await Promise.all([getShellWindow(), getShellInfo()]);
      if (active) setShell({ window, ...info });
      const stop = await listenShellInfo((next) => setShell({ window, ...next }));
      if (active) unlisten = stop;
      else stop();
    })();
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!shell) return;
    const root = document.documentElement;
    root.dataset.shell = shell.window;
    root.dataset.os = shell.os;
    root.dataset.material = shell.material;
    root.toggleAttribute('data-see-through', shell.seeThrough);
    // WebKit and Gecko accept url() in backdrop-filter and then ignore it.
    root.toggleAttribute('data-refracts', shell.window === 'browser' && 'chrome' in globalThis);
  }, [shell]);

  return shell;
}
