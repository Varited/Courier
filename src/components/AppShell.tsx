import { AnimatePresence, animate, motion, useReducedMotionConfig } from 'motion/react';
import { useEffect } from 'react';
import { ArrowLeftRight, Check, Download, Inbox, Navigation, RefreshCw, Settings, Users } from 'lucide-react';
import { cn } from '../lib/cn';
import { listenMainShown, startWindowDrag, windowAction } from '../lib/platform';
import { useShell } from '../lib/useShell';
import { useCourierStore, type Screen } from '../state/courier-store';
import { CourierMark } from './CourierMark';
import { ConnectionsScreen } from './screens/Connections';
import { InboxScreen, TransfersScreen } from './screens/Files';
import { HomeScreen } from './screens/Home';
import { SettingsScreen } from './screens/Settings';
import { SignInScreen } from './screens/SignIn';
import { Button, VerdictMark } from './ui';
import { WindowControls } from './WindowControls';

const NAV: { screen: Screen; icon: typeof Inbox }[] = [
  { screen: 'Home', icon: Navigation },
  { screen: 'Connections', icon: Users },
  { screen: 'Inbox', icon: Inbox },
  { screen: 'Transfers', icon: ArrowLeftRight },
  { screen: 'Settings', icon: Settings },
];

const SCREENS: Record<Screen, () => React.JSX.Element> = {
  Home: HomeScreen,
  Connections: ConnectionsScreen,
  Inbox: InboxScreen,
  Transfers: TransfersScreen,
  Settings: SettingsScreen,
};

/** The window has no frame to appear with, so the page makes the entrance. */
function useEntrance(active: boolean) {
  const reduceMotion = useReducedMotionConfig();
  useEffect(() => {
    const root = document.getElementById('root');
    if (!active || reduceMotion || !root) return undefined;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listenMainShown(() => {
      // Set by hand first: an animation only takes hold on the next frame.
      root.style.opacity = '0';
      void animate(
        root,
        { opacity: [0, 1], scale: [0.9, 1], y: [26, 0] },
        { type: 'spring', stiffness: 300, damping: 23, opacity: { duration: 0.16 } },
      ).then(() => root.removeAttribute('style'));
    }).then((stop) => {
      if (alive) unlisten = stop;
      else stop();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [active, reduceMotion]);
}

/**
 * One solid sheet resting on the window material. The frame around it stays
 * see-through so native glass or Mica shows wherever the OS provides it.
 */
function UpdateHeaderButton() {
  const store = useCourierStore();
  const { updateStatus, availableUpdate, updateProgress, updateError, currentVersion } = store;

  if (updateStatus === 'available' && availableUpdate) {
    return (
      <Button
        small
        kind="primary"
        aria-label={`Install update v${availableUpdate.version}`}
        title={`Download and install Courier v${availableUpdate.version}`}
        onClick={() => void store.installUpdate()}
      >
        <Download size={14} aria-hidden="true" />
        <span>Update v{availableUpdate.version}</span>
      </Button>
    );
  }

  if (updateStatus === 'downloading' || updateStatus === 'installing') {
    const pct =
      updateProgress && updateProgress.total > 0
        ? Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))
        : null;
    const label =
      updateStatus === 'installing'
        ? 'Installing…'
        : pct !== null
          ? `Downloading ${pct}%`
          : 'Downloading…';
    return (
      <Button small kind="primary" disabled aria-label={label}>
        <RefreshCw size={14} aria-hidden="true" className="animate-spin" />
        <span className="num">{label}</span>
      </Button>
    );
  }

  if (updateStatus === 'checking') {
    return (
      <Button small kind="quiet" disabled aria-label="Checking for updates">
        <RefreshCw size={14} aria-hidden="true" className="animate-spin" />
        <span>Checking…</span>
      </Button>
    );
  }

  if (updateStatus === 'up-to-date') {
    return (
      <Button
        small
        kind="quiet"
        aria-label="Up to date"
        title={`Courier v${currentVersion} is up to date (click to check again)`}
        onClick={() => void store.checkForUpdate()}
      >
        <Check size={14} aria-hidden="true" className="text-ok" />
        <span>Up to date</span>
      </Button>
    );
  }

  if (updateStatus === 'error') {
    return (
      <Button
        small
        kind="quiet"
        className="text-red hover:text-red"
        aria-label="Retry update check"
        title={updateError ?? 'Update failed'}
        onClick={() => void (availableUpdate ? store.installUpdate() : store.checkForUpdate())}
      >
        <RefreshCw size={14} aria-hidden="true" />
        <span>Retry update</span>
      </Button>
    );
  }

  return (
    <Button
      small
      kind="quiet"
      aria-label="Check for updates"
      title={`Courier v${currentVersion} — click to check for updates`}
      onClick={() => void store.checkForUpdate()}
    >
      <Check size={14} aria-hidden="true" className="text-ink-2" />
      <span>v{currentVersion}</span>
    </Button>
  );
}

export function AppShell() {
  const store = useCourierStore();
  const shell = useShell();
  const waiting: Partial<Record<Screen, number>> = {
    Inbox: store.inbox.length,
    Connections: store.pendingRequests.filter((request) => request.direction === 'incoming').length,
  };
  // Signed out there are no people or files, so there is nothing else to open.
  const nav = store.authUser ? NAV : NAV.filter(({ screen }) => screen === 'Home' || screen === 'Settings');
  const here = nav.some(({ screen }) => screen === store.screen) ? store.screen : 'Home';
  const Current = here === 'Home' && !store.authUser ? SignInScreen : SCREENS[here];
  const inWindow = shell.window === 'main';
  const trafficLights = inWindow && shell.os === 'macos';
  useEntrance(inWindow);

  return (
    <div className="flex h-dvh flex-col">
      <header
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 px-4',
          shell.window === 'mobile' ? 'min-h-13 pt-[env(safe-area-inset-top)]' : 'h-13',
          trafficLights && 'pl-21',
        )}
        onMouseDown={(event) => {
          // The window has no title bar, so this stands in for one.
          if (!inWindow || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
          // A drag would swallow the second click of a double-click.
          if (event.detail === 2) void windowAction('maximize');
          else void startWindowDrag();
        }}
      >
        <div className="flex shrink-0 items-center gap-2.5">
          <CourierMark size={34} />
          <span className="hidden text-[15px] font-bold tracking-tight [font-stretch:112%] sm:block">Courier</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <UpdateHeaderButton />
          {store.authUser && (
            <>
              <span className="hidden max-w-28 truncate text-[13px] font-medium text-ink-2 sm:inline">
                @{store.authUser.username}
              </span>
              <Button small kind="quiet" onClick={() => void store.signOut()}>
                Sign out
              </Button>
            </>
          )}
          {inWindow && !trafficLights && <WindowControls />}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
        <nav
          aria-label="Main"
          className={cn(
            'flex shrink-0 justify-between gap-0.5 px-2 py-1.5 md:w-46 md:flex-col md:justify-start md:px-3 md:py-1',
            shell.window === 'mobile' && 'border-t border-line bg-window/95 pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur',
          )}
        >
          {nav.map(({ screen, icon: Icon }) => {
            const active = here === screen;
            const count = waiting[screen] ?? 0;
            return (
              <button
                key={screen}
                type="button"
                aria-current={active ? 'page' : undefined}
                aria-description={count > 0 ? `${count} waiting` : undefined}
                onClick={() => store.setScreen(screen)}
                className={cn(
                  'group relative flex flex-1 flex-col items-center gap-0.5 rounded-[10px] px-1 py-1.5 text-[11px] font-medium md:h-9 md:flex-none md:flex-row md:gap-2.5 md:px-2.5 md:py-0 md:text-sm',
                  active ? 'text-ink' : 'text-ink-2 hover:text-ink',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="nav-here"
                    className="absolute inset-0 rounded-[10px] bg-raised shadow-[var(--shadow-1)]"
                    transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                  />
                )}
                <Icon size={17} strokeWidth={2.1} aria-hidden="true" className="relative" />
                <span className="relative">{screen === 'Home' && !store.authUser ? 'Sign in' : screen}</span>
                {count > 0 && (
                  <span
                    aria-hidden="true"
                    className="num absolute right-2 top-0.5 min-w-4.5 rounded-full bg-red px-1 text-center text-[11px] font-bold leading-4.5 text-sheet md:static md:relative md:ml-auto"
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-sheet shadow-[var(--shadow-1)] md:mb-2.5 md:mr-2.5 md:rounded-[16px]">
          <motion.div
            key={store.authUser ? here : `out-${here}`}
            className="scroll-quiet h-full overflow-y-auto"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            <Current />
          </motion.div>
          <AnimatePresence>
            {store.verdict && (
              <span key={store.verdict.id} aria-hidden="true" className="verdict-wash" data-tone={store.verdict.tone} />
            )}
          </AnimatePresence>
          {/* In a browser the pill is right there and says it already. */}
          {shell.window === 'main' && (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4" role="status">
              <AnimatePresence mode="popLayout">
                {store.verdict && (
                  <motion.div
                    key={store.verdict.id}
                    className="flex max-w-full items-center gap-3 rounded-[16px] bg-raised py-2.5 pl-3 pr-5 shadow-[var(--shadow-2)]"
                    initial={{ y: 60, opacity: 0, scale: 0.9 }}
                    animate={{ y: 0, opacity: 1, scale: 1 }}
                    exit={{ y: 24, opacity: 0, transition: { duration: 0.18 } }}
                    transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                  >
                    <VerdictMark tone={store.verdict.tone} size={34} />
                    <span className="min-w-0">
                      <span className={cn('block font-semibold', store.verdict.tone === 'good' ? 'text-ok' : 'text-red')}>
                        {store.verdict.title}
                      </span>
                      <span className="block truncate text-[13px] text-ink-2">{store.verdict.detail}</span>
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
