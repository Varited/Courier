export type ThemePreference = 'system' | 'dark' | 'light';
export type FirewallPreference = 'strict' | 'balanced' | 'off';

export interface Preferences {
  theme: ThemePreference;
  notifications: boolean;
  sounds: boolean;
  /** Play every animation, even where the system asks for fewer. */
  alwaysAnimate: boolean;
  /** The resting pill stands on its end. Never on a taskbar or in a notch. */
  uprightPill: boolean;
  /** Restore the saved pill position on startup instead of aligning at top center. */
  rememberPillPosition: boolean;
  /** Automatically check for updates and replace the app when idle. */
  autoUpdate: boolean;
  /** Safety scanner policy for incoming files. */
  firewallPolicy: FirewallPreference;
  /** Use server-side AI (Hack Club AI) for smarter summaries, renames, and risk checks. */
  aiAssist: boolean;
  /** Has seen the welcome, or skipped it. */
  onboarded: boolean;
}

export const PREFS_STORAGE_KEY = 'courier.prefs';

const DEFAULTS: Preferences = {
  theme: 'system',
  notifications: true,
  sounds: true,
  alwaysAnimate: false,
  uprightPill: false,
  rememberPillPosition: false,
  autoUpdate: true,
  firewallPolicy: 'balanced',
  aiAssist: true,
  onboarded: false,
};

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}') as Partial<Preferences>;
    return {
      theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : DEFAULTS.theme,
      notifications: raw.notifications ?? DEFAULTS.notifications,
      sounds: raw.sounds ?? DEFAULTS.sounds,
      alwaysAnimate: raw.alwaysAnimate ?? DEFAULTS.alwaysAnimate,
      uprightPill: raw.uprightPill ?? DEFAULTS.uprightPill,
      rememberPillPosition: raw.rememberPillPosition ?? DEFAULTS.rememberPillPosition,
      autoUpdate: raw.autoUpdate ?? DEFAULTS.autoUpdate,
      firewallPolicy:
        raw.firewallPolicy === 'strict' || raw.firewallPolicy === 'off'
          ? raw.firewallPolicy
          : DEFAULTS.firewallPolicy,
      aiAssist: raw.aiAssist ?? DEFAULTS.aiAssist,
      onboarded: raw.onboarded ?? DEFAULTS.onboarded,
    };
  } catch {
    return DEFAULTS;
  }
}

export function savePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable: the choice lasts until the window closes */
  }
}
