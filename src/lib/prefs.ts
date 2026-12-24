export type ThemePreference = 'system' | 'dark' | 'light';

export interface Preferences {
  theme: ThemePreference;
  notifications: boolean;
}

export const PREFS_STORAGE_KEY = 'courier.prefs';

const DEFAULTS: Preferences = { theme: 'system', notifications: true };

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}') as Partial<Preferences>;
    return {
      theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : DEFAULTS.theme,
      notifications: raw.notifications ?? DEFAULTS.notifications,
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
