import { motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { getLaunchAtLogin, platformDeviceLabel, setLaunchAtLogin } from '../../lib/platform';
import type { ThemePreference } from '../../lib/prefs';
import { useShell } from '../../lib/useShell';
import { useCourierStore } from '../../state/courier-store';
import { Button } from '../ui';
import { Group, Page } from './Page';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Match system' },
  { value: 'light', label: 'Day' },
  { value: 'dark', label: 'Night' },
];

function Row({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
      <div>
        <p className="font-medium">{label}</p>
        {detail && <p className="text-[13px] text-ink-2">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex h-6.5 w-11 items-center rounded-full p-0.5 transition-colors duration-200',
        checked ? 'justify-end bg-blue' : 'justify-start bg-ink-2/45',
      )}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
        className="h-5.5 w-5.5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)]"
      />
    </button>
  );
}

function Devices() {
  const [devices, setDevices] = useState<Array<{ id: string; device_name: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .listDevices()
      .then((result) => active && setDevices(result.devices ?? []))
      .catch(() => active && setError('Your devices could not be loaded.'));
    return () => {
      active = false;
    };
  }, []);

  const revoke = async (id: string) => {
    setError(null);
    try {
      await api.revokeDevice(id);
      setDevices((current) => current?.filter((device) => device.id !== id) ?? null);
    } catch {
      setError('That device could not be signed out. Try again.');
    }
  };

  return (
    <Group title="Signed-in devices">
      {devices === null && !error && <p className="py-4 text-ink-2">Loading…</p>}
      {devices?.map((device) => (
        <Row key={device.id} label={device.device_name}>
          <Button small kind="quiet" onClick={() => void revoke(device.id)}>
            Sign out device
          </Button>
        </Row>
      ))}
      {error && (
        <p role="alert" className="py-4 text-red">
          {error}
        </p>
      )}
    </Group>
  );
}

export function SettingsScreen() {
  const store = useCourierStore();
  const shell = useShell();
  const [launch, setLaunch] = useState<boolean | null>(null);
  const [launchError, setLaunchError] = useState(false);

  useEffect(() => {
    void getLaunchAtLogin()
      .then(setLaunch)
      .catch(() => setLaunch(null));
  }, []);

  const changeLaunch = async (enabled: boolean) => {
    setLaunch(enabled);
    setLaunchError(false);
    try {
      await setLaunchAtLogin(enabled);
    } catch {
      setLaunch(!enabled);
      setLaunchError(true);
    }
  };

  return (
    <Page title="Settings">
      <Group title="Appearance">
        <Row label="Theme">
          <div role="radiogroup" aria-label="Theme" className="flex rounded-[10px] bg-hover p-0.5">
            {THEMES.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={store.theme === value}
                onClick={() => store.setTheme(value)}
                className={cn(
                  'relative h-8 rounded-[8px] px-3 text-[13px] font-medium',
                  store.theme === value ? 'text-ink' : 'text-ink-2 hover:text-ink',
                )}
              >
                {store.theme === value && (
                  <motion.span
                    layoutId="theme-choice"
                    className="absolute inset-0 rounded-[8px] bg-raised shadow-[0_1px_3px_rgba(10,20,40,0.2)]"
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </Row>
      </Group>

      <Group title={platformDeviceLabel(shell.os)}>
        <Row label="Notifications" detail="When someone wants to send you a file">
          <Switch
            label="Notifications"
            checked={store.notificationsEnabled}
            onChange={store.setNotificationsEnabled}
          />
        </Row>
        {launch !== null && (
          <Row
            label="Open at login"
            detail={launchError ? 'The system refused the change.' : 'Keeps the pill ready when you start up'}
          >
            <Switch label="Open at login" checked={launch} onChange={(on) => void changeLaunch(on)} />
          </Row>
        )}
      </Group>

      {store.authUser && <Devices />}
    </Page>
  );
}
