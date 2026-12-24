import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Home,
  Inbox,
  Settings,
  Users,
} from 'lucide-react';
import {
  detectBrowserPlatform,
  getHostPlatform,
  startWindowDrag,
  type HostPlatform,
} from '../lib/platform';
import { useCourierStore, type Screen } from '../state/courier-store';
import { CourierMark } from './CourierMark';
import {
  ConnectionsScreen,
  HomeScreen,
  InboxScreen,
  SettingsScreen,
  TransfersScreen,
} from './screens';

const NAV: { screen: Screen; icon: typeof Home }[] = [
  { screen: 'Home', icon: Home },
  { screen: 'Connections', icon: Users },
  { screen: 'Inbox', icon: Inbox },
  { screen: 'Transfers', icon: ArrowLeftRight },
  { screen: 'Settings', icon: Settings },
];

export function AppShell({
  compact = false,
  nativeTitlebar = false,
}: {
  compact?: boolean;
  nativeTitlebar?: boolean;
}) {
  const store = useCourierStore();
  const reduceMotion = useReducedMotion();
  const [platform, setPlatform] = useState<HostPlatform>(() => detectBrowserPlatform());

  useEffect(() => {
    void getHostPlatform().then(setPlatform);
  }, []);

  return (
    <div className={`app-shell relative overflow-hidden ${compact ? 'h-full rounded-[28px]' : 'min-h-screen'} text-[var(--text)]`}>
      <div className={`relative flex h-full flex-col ${compact ? 'min-h-0' : 'min-h-screen'}`}>
        <header
          className="flex items-center justify-between px-6 pb-3 pt-5"
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) return;
            void startWindowDrag();
          }}
        >
          <div className={`flex items-center gap-3 ${nativeTitlebar && platform === 'macos' ? 'pl-14' : ''}`}>
            <CourierMark />
            <div>
              <p className="text-xl font-semibold leading-none">Courier</p>
              <p className="text-[11px] text-[var(--text-muted)]">File transfer for people you know</p>
            </div>
          </div>
          <div className="rounded-full border border-[var(--line)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
            Preview data
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <nav className="flex w-52 flex-col gap-1 px-4 py-3">
            {NAV.map(({ screen, icon: Icon }) => {
              const active = store.screen === screen;
              return (
                <motion.button
                  key={screen}
                  type="button"
                  onClick={() => store.setScreen(screen)}
                  whileHover={reduceMotion ? undefined : { x: 3 }}
                  whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                  className={`nav-item relative flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ${
                    active ? 'is-active' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-pill"
                      className="absolute inset-y-1 left-1 w-0.5 rounded-full bg-[var(--mint)]"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <Icon size={16} className="relative" />
                  <span className="relative">{screen}</span>
                </motion.button>
              );
            })}
          </nav>
          <main className={`min-w-0 flex-1 overflow-auto px-4 pr-6 ${compact ? 'pb-28' : 'pb-6'}`}>
            <AnimatePresence mode="wait">
              <motion.div
                key={store.screen}
                initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
              >
                {store.screen === 'Home' && <HomeScreen />}
                {store.screen === 'Connections' && <ConnectionsScreen />}
                {store.screen === 'Inbox' && <InboxScreen />}
                {store.screen === 'Transfers' && <TransfersScreen />}
                {store.screen === 'Settings' && <SettingsScreen />}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>
    </div>
  );
}
