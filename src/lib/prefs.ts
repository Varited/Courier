export type ThemePreference = 'system' | 'dark' | 'light';

export interface Preferences {
  theme: ThemePreference;
  notifications: boolean;
  sounds: boolean;
  /** Has seen the welcome, or skipped it. */
  onboarded: boolean;
}

export const PREFS_STORAGE_KEY = 'courier.prefs';

const DEFAULTS: Preferences = {
  theme: 'system',
  notifications: true,
  sounds: true,
  onboarded: false,
};

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}') as Partial<Preferences>;
    return {
      theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : DEFAULTS.theme,
      notifications: raw.notifications ?? DEFAULTS.notifications,
      sounds: raw.sounds ?? DEFAULTS.sounds,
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
