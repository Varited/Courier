import { useEffect, useState } from 'react';
import { Search, Shield, Wifi } from 'lucide-react';
import { formatBytes } from '../lib/format';
import {
  detectBrowserPlatform,
  getHostPlatform,
  openFileLocation,
  platformDeviceLabel,
  type HostPlatform,
} from '../lib/platform';
import { useCourierStore } from '../state/courier-store';
import { FadeIn, SpotlightCard } from './motion';

export function HomeScreen() {
  const store = useCourierStore();
  const online = store.connections.filter((person) => person.online);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <FadeIn className="lg:col-span-2">
        <SpotlightCard className="p-5">
          <p className="text-xs uppercase tracking-[0.22em] text-[var(--text-muted)]">Now</p>
          <h2 className="mt-2 text-3xl font-semibold">Ready to send</h2>
          <p className="mt-2 max-w-xl text-sm text-[var(--text-muted)]">
            Drop a file on the pill, pick a connection, and Courier handles the rest. Preview data is shown until the live backend is connected.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <Stat label="Online" value={String(online.length)} />
            <Stat label="Inbox" value={String(store.inbox.length)} />
            <Stat label="Transfers" value={String(store.transfers.length)} />
          </div>
        </SpotlightCard>
      </FadeIn>
      <FadeIn delay={0.08}>
        <SpotlightCard className="p-5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Wifi size={16} className="text-[var(--mint)]" />
            Online now
          </div>
          <div className="mt-4 space-y-2">
            {online.map((person) => (
              <div key={person.id} className="flex items-center justify-between rounded-2xl border border-[var(--line)] px-3 py-2 text-sm">
                <span>{person.username}</span>
                <span className="text-[11px] text-[var(--mint)]">Online</span>
              </div>
            ))}
          </div>
        </SpotlightCard>
      </FadeIn>
      <FadeIn delay={0.12} className="lg:col-span-3">
        <SpotlightCard className="p-5">
          <h3 className="text-sm font-medium">Recent activity</h3>
          <div className="mt-3 divide-y divide-[var(--line)]">
            {store.transfers.slice(0, 4).map((item) => (
              <div key={item.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <p>{item.fileName}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {item.direction === 'outgoing' ? 'To' : 'From'} {item.peer}
                  </p>
                </div>
                <span className="text-xs capitalize text-[var(--text-muted)]">{item.state}</span>
              </div>
            ))}
          </div>
        </SpotlightCard>
      </FadeIn>
    </div>
  );
}

export function ConnectionsScreen() {
  const store = useCourierStore();
  const match = store.lookupConnection();

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <SpotlightCard className="p-5">
        <h2 className="text-lg font-semibold">Find by exact username</h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">Courier does not offer a public directory.</p>
        <label className="mt-4 flex items-center gap-2 rounded-2xl border border-[var(--line)] px-3 py-2">
          <Search size={16} className="text-[var(--text-muted)]" />
          <input
            value={store.usernameQuery}
            onChange={(event) => store.setUsernameQuery(event.target.value)}
            placeholder="maya.chen"
            className="w-full bg-transparent text-sm outline-none"
          />
        </label>
        <div className="mt-3 rounded-2xl border border-[var(--line)] px-3 py-3 text-sm">
          {store.usernameQuery.trim() === ''
            ? 'Enter a full username to look someone up.'
            : match
              ? `${match.username} is ${match.online ? 'online' : 'offline'}.`
              : 'No exact match.'}
        </div>
      </SpotlightCard>
      <SpotlightCard className="p-5">
        <h3 className="text-sm font-medium">Your connections</h3>
        <div className="mt-3 space-y-2">
          {store.connections.map((person) => (
            <div key={person.id} className="flex items-center justify-between rounded-2xl border border-[var(--line)] px-3 py-3">
              <div>
                <p className="text-sm">{person.username}</p>
                <p className="text-xs text-[var(--text-muted)]">{person.online ? 'Available' : 'Offline'}</p>
              </div>
              <button type="button" className="text-xs text-[var(--text-muted)]">
                Remove
              </button>
            </div>
          ))}
        </div>
      </SpotlightCard>
    </div>
  );
}

export function InboxScreen() {
  const store = useCourierStore();
  return (
    <SpotlightCard className="p-5">
      <h2 className="text-lg font-semibold">Inbox</h2>
      <div className="mt-4 space-y-3">
        {store.inbox.length === 0 && (
          <p className="text-sm text-[var(--text-muted)]">No files waiting.</p>
        )}
        {store.inbox.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] px-4 py-3">
            <div>
              <p className="text-sm font-medium">{item.fileName}</p>
              <p className="text-xs text-[var(--text-muted)]">
                From {item.from} · {formatBytes(item.fileSize)}
                {item.waiting ? ' · waiting for you to come online' : ''}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="rounded-full border border-[var(--line)] px-3 py-1.5 text-xs" onClick={() => store.declineIncoming(item)}>
                Decline
              </button>
              <button
                type="button"
                className="rounded-full bg-[var(--mint)] px-3 py-1.5 text-xs font-semibold text-[#062016]"
                onClick={() => store.acceptIncoming(item)}
              >
                Accept
              </button>
            </div>
          </div>
        ))}
      </div>
    </SpotlightCard>
  );
}

export function TransfersScreen() {
  const store = useCourierStore();
  return (
    <SpotlightCard className="p-5">
      <h2 className="text-lg font-semibold">Transfers</h2>
      <div className="mt-4 space-y-2">
        {store.transfers.map((item) => (
          <div key={item.id} className="rounded-2xl border border-[var(--line)] px-4 py-3">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium">{item.fileName}</span>
              <span className="capitalize text-xs text-[var(--text-muted)]">{item.state}</span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {item.peer} · {formatBytes(item.fileSize)} · {item.route}
            </p>
            {item.state === 'completed' && item.path && (
              <button
                type="button"
                className="mt-2 text-xs text-[var(--brass)]"
                onClick={() => void openFileLocation(item.path!)}
              >
                Open file location
              </button>
            )}
          </div>
        ))}
      </div>
    </SpotlightCard>
  );
}

export function SettingsScreen() {
  const store = useCourierStore();
  const [platform, setPlatform] = useState<HostPlatform>(() => detectBrowserPlatform());

  useEffect(() => {
    void getHostPlatform().then(setPlatform);
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <SpotlightCard className="p-5">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <div className="mt-4 flex gap-2">
          {(['system', 'dark', 'light'] as const).map((theme) => (
            <button
              key={theme}
              type="button"
              onClick={() => store.setTheme(theme)}
              className={`rounded-full px-3 py-1.5 text-xs capitalize ${
                store.theme === theme ? 'bg-[var(--brass)] text-[#062016]' : 'border border-[var(--line)]'
              }`}
            >
              {theme}
            </button>
          ))}
        </div>
      </SpotlightCard>
      <SpotlightCard className="p-5">
        <div className="flex items-center gap-2">
          <Shield size={16} />
          <h2 className="text-lg font-semibold">{platformDeviceLabel(platform)}</h2>
        </div>
        <label className="mt-4 flex cursor-pointer items-center justify-between rounded-2xl border border-[var(--line)] px-3 py-3 text-sm">
          Notifications
          <input
            type="checkbox"
            checked={store.notificationsEnabled}
            onChange={(event) => store.setNotificationsEnabled(event.target.checked)}
          />
        </label>
        <label className="mt-3 flex cursor-pointer items-center justify-between rounded-2xl border border-[var(--line)] px-3 py-3 text-sm">
          Sound effects
          <input
            type="checkbox"
            checked={store.soundsEnabled}
            onChange={(event) => store.setSoundsEnabled(event.target.checked)}
          />
        </label>
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          The pill remembers its last position. Startup launch and native notifications land with the next desktop pass.
        </p>
      </SpotlightCard>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-[var(--line)] px-3 py-3">
      <p className="text-xs text-[var(--text-muted)]">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </div>
  );
}
