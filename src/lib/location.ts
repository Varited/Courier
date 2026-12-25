/** Approximate geographic location shown on Courier's globe map. */
export interface UserLocation {
  lat: number;
  lon: number;
  label: string;
}

export const LOCATION_STORAGE_KEY = 'courier.location';
const LOCATION_TTL_MS = 6 * 60 * 60 * 1000;

const TIMEZONE_COORDS: Record<string, UserLocation> = {
  'Asia/Kolkata': { lat: 20.59, lon: 78.96, label: 'India' },
  'Asia/Calcutta': { lat: 22.57, lon: 88.36, label: 'Kolkata' },
  'Asia/Dubai': { lat: 25.2, lon: 55.27, label: 'Dubai' },
  'Asia/Singapore': { lat: 1.35, lon: 103.82, label: 'Singapore' },
  'Asia/Tokyo': { lat: 35.68, lon: 139.69, label: 'Tokyo' },
  'Asia/Seoul': { lat: 37.57, lon: 126.98, label: 'Seoul' },
  'Asia/Shanghai': { lat: 31.23, lon: 121.47, label: 'Shanghai' },
  'Asia/Hong_Kong': { lat: 22.32, lon: 114.17, label: 'Hong Kong' },
  'Asia/Bangkok': { lat: 13.75, lon: 100.5, label: 'Bangkok' },
  'Asia/Jakarta': { lat: -6.21, lon: 106.85, label: 'Jakarta' },
  'Asia/Manila': { lat: 14.6, lon: 120.98, label: 'Manila' },
  'Asia/Karachi': { lat: 24.86, lon: 67.01, label: 'Karachi' },
  'Asia/Dhaka': { lat: 23.81, lon: 90.41, label: 'Dhaka' },
  'Europe/London': { lat: 51.51, lon: -0.13, label: 'London' },
  'Europe/Dublin': { lat: 53.35, lon: -6.26, label: 'Dublin' },
  'Europe/Paris': { lat: 48.86, lon: 2.35, label: 'Paris' },
  'Europe/Berlin': { lat: 52.52, lon: 13.4, label: 'Berlin' },
  'Europe/Amsterdam': { lat: 52.37, lon: 4.9, label: 'Amsterdam' },
  'Europe/Madrid': { lat: 40.42, lon: -3.7, label: 'Madrid' },
  'Europe/Rome': { lat: 41.9, lon: 12.5, label: 'Rome' },
  'Europe/Zurich': { lat: 47.37, lon: 8.54, label: 'Zurich' },
  'Europe/Stockholm': { lat: 59.33, lon: 18.07, label: 'Stockholm' },
  'Europe/Warsaw': { lat: 52.23, lon: 21.01, label: 'Warsaw' },
  'Europe/Istanbul': { lat: 41.01, lon: 28.98, label: 'Istanbul' },
  'Europe/Moscow': { lat: 55.76, lon: 37.62, label: 'Moscow' },
  'America/New_York': { lat: 40.71, lon: -74.01, label: 'New York' },
  'America/Chicago': { lat: 41.88, lon: -87.63, label: 'Chicago' },
  'America/Denver': { lat: 39.74, lon: -104.99, label: 'Denver' },
  'America/Los_Angeles': { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
  'America/Toronto': { lat: 43.65, lon: -79.38, label: 'Toronto' },
  'America/Vancouver': { lat: 49.28, lon: -123.12, label: 'Vancouver' },
  'America/Mexico_City': { lat: 19.43, lon: -99.13, label: 'Mexico City' },
  'America/Sao_Paulo': { lat: -23.55, lon: -46.63, label: 'São Paulo' },
  'America/Argentina/Buenos_Aires': { lat: -34.6, lon: -58.38, label: 'Buenos Aires' },
  'Africa/Johannesburg': { lat: -26.2, lon: 28.05, label: 'Johannesburg' },
  'Africa/Cairo': { lat: 30.04, lon: 31.24, label: 'Cairo' },
  'Africa/Lagos': { lat: 6.52, lon: 3.38, label: 'Lagos' },
  'Africa/Nairobi': { lat: -1.29, lon: 36.82, label: 'Nairobi' },
  'Australia/Sydney': { lat: -33.87, lon: 151.21, label: 'Sydney' },
  'Australia/Melbourne': { lat: -37.81, lon: 144.96, label: 'Melbourne' },
  'Australia/Perth': { lat: -31.95, lon: 115.86, label: 'Perth' },
  'Pacific/Auckland': { lat: -36.85, lon: 174.76, label: 'Auckland' },
};

export function isValidLocation(value: unknown): value is UserLocation {
  if (!value || typeof value !== 'object') return false;
  const loc = value as Partial<UserLocation>;
  return (
    typeof loc.lat === 'number' &&
    typeof loc.lon === 'number' &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lon) &&
    loc.lat >= -90 &&
    loc.lat <= 90 &&
    loc.lon >= -180 &&
    loc.lon <= 180
  );
}

/** Deterministic offline fallback based on the device's IANA time zone. */
export function guessLocationFromTimezone(tz?: string): UserLocation {
  const zone = tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone && TIMEZONE_COORDS[zone]) return TIMEZONE_COORDS[zone];
  if (zone?.startsWith('America/')) return { lat: 39.83, lon: -98.58, label: 'Americas' };
  if (zone?.startsWith('Europe/')) return { lat: 50.11, lon: 8.68, label: 'Europe' };
  if (zone?.startsWith('Asia/')) return { lat: 28.61, lon: 77.21, label: 'Asia' };
  if (zone?.startsWith('Africa/')) return { lat: 1.37, lon: 32.29, label: 'Africa' };
  if (zone?.startsWith('Australia/')) return { lat: -25.27, lon: 133.77, label: 'Australia' };
  return { lat: 20, lon: 0, label: 'Earth' };
}

export function loadCachedLocation(): UserLocation | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCATION_STORAGE_KEY) ?? 'null') as {
      location?: UserLocation;
      savedAt?: number;
    } | null;
    if (!raw?.location || !isValidLocation(raw.location)) return null;
    if (!raw.savedAt || Date.now() - raw.savedAt > LOCATION_TTL_MS) return null;
    return raw.location;
  } catch {
    return null;
  }
}

export function saveCachedLocation(location: UserLocation): void {
  try {
    localStorage.setItem(
      LOCATION_STORAGE_KEY,
      JSON.stringify({ location, savedAt: Date.now() }),
    );
  } catch {
    /* ignore storage errors */
  }
}

/**
 * Resolves the user's approximate location via a free, CORS-enabled IP lookup
 * (no API key needed), falling back cleanly to the system time zone.
 */
export async function detectUserLocation(fetchImpl: typeof fetch = fetch): Promise<UserLocation> {
  const cached = loadCachedLocation();
  if (cached) return cached;

  try {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 3500);
    const response = await fetchImpl('https://get.geojs.io/v1/ip/geo.json', {
      signal: controller.signal,
    });
    globalThis.clearTimeout(timer);
    if (response.ok) {
      const data = (await response.json()) as {
        latitude?: string | number;
        longitude?: string | number;
        city?: string;
        country?: string;
      };
      const lat = Number(data.latitude);
      const lon = Number(data.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const label = [data.city, data.country].filter(Boolean).join(', ') || data.country || 'Here';
        const location: UserLocation = { lat, lon, label };
        saveCachedLocation(location);
        return location;
      }
    }
  } catch {
    /* offline or blocked — fall back to timezone */
  }

  return guessLocationFromTimezone();
}

/** Projects (lat, lon) onto a canvas with gentle margins so pins never clip. */
export function projectGeo(
  lat: number,
  lon: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const padX = Math.max(44, width * 0.06);
  const padY = Math.max(54, height * 0.12);
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  const nx = (Math.max(-180, Math.min(180, lon)) + 180) / 360;
  const ny = (90 - Math.max(-70, Math.min(82, lat))) / 152;
  return {
    x: padX + nx * usableW,
    y: padY + ny * usableH,
  };
}
