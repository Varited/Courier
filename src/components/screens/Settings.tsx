import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useCloudAiStatus } from '../../lib/ai';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { getLaunchAtLogin, platformDeviceLabel, setLaunchAtLogin } from '../../lib/platform';
import type { FirewallPreference, ThemePreference } from '../../lib/prefs';
import { useShell } from '../../lib/useShell';
import { useCourierStore } from '../../state/courier-store';
import { Button, Row, Switch } from '../ui';
import { Group, Page } from './Page';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Match system' },
  { value: 'light', label: 'Day' },
  { value: 'dark', label: 'Night' },
];

const FIREWALL_POLICIES: { value: FirewallPreference; label: string }[] = [
  { value: 'strict', label: 'Strict' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'off', label: 'Off' },
];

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
  const aiStatus = useCloudAiStatus(store.aiAssist);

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
        <Row label="Always animate" detail="Play every animation, even if this computer has them turned off">
          <Switch label="Always animate" checked={store.alwaysAnimate} onChange={store.setAlwaysAnimate} />
        </Row>
        {shell.pill.style !== 'notch' && shell.pill.style !== 'mobile' && (
          <Row label="Upright pill" detail="Stands on its end, anywhere but on the taskbar">
            <Switch label="Upright pill" checked={store.uprightPill} onChange={store.setUprightPill} />
          </Row>
        )}
        {shell.pill.style !== 'notch' && shell.pill.style !== 'mobile' && (
          <Row
            label="Remember my pill position after startup"
            detail="Restore where you left the pill instead of placing it at the top center"
          >
            <Switch
              label="Remember my pill position after startup"
              checked={store.rememberPillPosition}
              onChange={store.setRememberPillPosition}
            />
          </Row>
        )}
      </Group>

      <Group title={platformDeviceLabel(shell.os)}>
        <Row label="Notifications" detail="When someone wants to send you a file">
          <Switch
            label="Notifications"
            checked={store.notificationsEnabled}
            onChange={store.setNotificationsEnabled}
          />
        </Row>
        <Row label="Sounds" detail="A knock when a file arrives, and a tone for sent or failed">
          <Switch label="Sounds" checked={store.soundsEnabled} onChange={store.setSoundsEnabled} />
        </Row>
        {launch !== null && (
          <Row
            label="Open at login"
            detail={
              launchError
                ? 'The system refused the change.'
                : launch
                  ? 'Courier starts when you log in'
                  : 'Courier stays closed until you open it'
            }
          >
            <Switch label="Open at login" checked={launch} onChange={(on) => void changeLaunch(on)} />
          </Row>
        )}
      </Group>

      <Group title="Updates">
        <Row
          label="Auto-update"
          detail={
            shell.os === 'android'
              ? 'Check automatically and show a button when a new APK release is ready'
              : 'Check for new releases and replace the app automatically when no transfer is running'
          }
        >
          <Switch label="Auto-update" checked={store.autoUpdate} onChange={store.setAutoUpdate} />
        </Row>
        <Row
          label="Courier version"
          detail={
            store.updateStatus === 'available' && store.availableUpdate
              ? `Version ${store.availableUpdate.version} is ready (you have v${store.currentVersion})`
              : store.updateStatus === 'up-to-date'
                ? `Courier v${store.currentVersion} is up to date`
                : store.updateStatus === 'error'
                  ? store.updateError ?? 'Update check failed.'
                  : `Installed: v${store.currentVersion}`
          }
        >
          {store.updateStatus === 'available' && store.availableUpdate ? (
            <Button small kind="primary" onClick={() => void store.installUpdate()}>
              Update to v{store.availableUpdate.version}
            </Button>
          ) : (
            <Button
              small
              disabled={
                store.updateStatus === 'checking' ||
                store.updateStatus === 'downloading' ||
                store.updateStatus === 'installing'
              }
              onClick={() => void store.checkForUpdate()}
            >
              {store.updateStatus === 'checking'
                ? 'Checking…'
                : store.updateStatus === 'downloading'
                  ? 'Downloading…'
                  : store.updateStatus === 'installing'
                    ? 'Installing…'
                    : 'Check for updates'}
            </Button>
          )}
        </Row>
      </Group>

      <Group title="Security">
        <Row
          label="File firewall"
          detail="Blocks spoofed extensions, hidden bidi tricks, executable header mismatches, and ZIP bombs (max 1 GB offline)"
        >
          <div role="radiogroup" aria-label="File firewall" className="flex rounded-[10px] bg-hover p-0.5">
            {FIREWALL_POLICIES.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={store.firewallPolicy === value}
                onClick={() => store.setFirewallPolicy(value)}
                className={cn(
                  'relative h-8 rounded-[8px] px-3 text-[13px] font-medium',
                  store.firewallPolicy === value ? 'text-ink' : 'text-ink-2 hover:text-ink',
                )}
              >
                {store.firewallPolicy === value && (
                  <motion.span
                    layoutId="firewall-choice"
                    className="absolute inset-0 rounded-[8px] bg-raised shadow-[0_1px_3px_rgba(10,20,40,0.2)]"
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row
          label="AI assistant"
          detail={
            !store.aiAssist
              ? 'Using on-device rules only — turn on to enable Hack Club AI previews'
              : aiStatus?.enabled
                ? `Connected via server (${aiStatus.model}) — sends small previews only, never full files`
                : 'Uses server AI (Hack Club AI) when available; falls back to on-device rules automatically'
          }
        >
          <Switch label="AI assistant" checked={store.aiAssist} onChange={store.setAiAssist} />
        </Row>
      </Group>

      <Group title="Welcome">
        <Row label="First-run tour" detail="The opening, the theme, the pill and a practice send">
          <Button small onClick={store.replayWelcome}>
            Play again
          </Button>
        </Row>
      </Group>

      {store.authUser && <Devices />}
    </Page>
  );
}
