import { motion } from 'motion/react';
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
import { AuthOverlay } from './AuthOverlay';
import { CourierMark } from './CourierMark';
import { AuroraBackdrop } from './motion';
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
  const [platform, setPlatform] = useState<HostPlatform>(() => detectBrowserPlatform());

  useEffect(() => {
    void getHostPlatform().then(setPlatform);
  }, []);

  return (
    <div className={`relative overflow-hidden ${compact ? 'h-full rounded-[28px]' : 'min-h-screen'} bg-[var(--bg)] text-[var(--text)]`}>
      <AuroraBackdrop />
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
          <div className="flex items-center gap-2">
            {store.authUser ? (
              <>
                <span className="rounded-full border border-[var(--line)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
                  @{store.authUser.username}
                </span>
                <button
                  type="button"
                  onClick={() => void store.signOut()}
                  className="rounded-full border border-[var(--line)] px-3 py-1 text-[11px] text-[var(--text-muted)] transition hover:text-[var(--text)]"
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <span className="rounded-full border border-[var(--line)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
                  Preview data
                </span>
                <button
                  type="button"
                  onClick={() => store.setShowAuth(true)}
                  className="rounded-full bg-[var(--brass)] px-3 py-1 text-[11px] font-semibold text-[#1b140c] transition hover:opacity-90"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <nav className="flex w-52 flex-col gap-1 px-4 py-3">
            {NAV.map(({ screen, icon: Icon }) => {
              const active = store.screen === screen;
              return (
                <button
                  key={screen}
                  type="button"
                  onClick={() => store.setScreen(screen)}
                  className={`relative flex items-center gap-2 rounded-2xl px-3 py-2 text-sm ${
                    active ? 'text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-pill"
                      className="absolute inset-0 rounded-2xl bg-white/8"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    />
                  )}
                  <Icon size={16} className="relative" />
                  <span className="relative">{screen}</span>
                </button>
              );
            })}
          </nav>
          <main className={`min-w-0 flex-1 overflow-auto px-4 pr-6 ${compact ? 'pb-28' : 'pb-6'}`}>
            {store.screen === 'Home' && <HomeScreen />}
            {store.screen === 'Connections' && <ConnectionsScreen />}
            {store.screen === 'Inbox' && <InboxScreen />}
            {store.screen === 'Transfers' && <TransfersScreen />}
            {store.screen === 'Settings' && <SettingsScreen />}
          </main>
        </div>
      </div>
      {store.showAuth && <AuthOverlay />}
    </div>
  );
}
