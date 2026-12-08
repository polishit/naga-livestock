import type { ScanPurpose } from '@livestock/shared';

/**
 * Where and why scans are made. "Checkpoint mode" is for staff at a checkpoint or slaughterhouse:
 * every scan is logged as a checkpoint scan with the place name. Kept on this device.
 */
export interface ScanMode {
  checkpoint: boolean;
  place: string;
  useLocation: boolean;
}
const KEY = 'livestock:scan-mode';

export function getScanMode(): ScanMode {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ScanMode>;
    return { checkpoint: !!v.checkpoint, place: v.place ?? '', useLocation: !!v.useLocation };
  } catch {
    return { checkpoint: false, place: '', useLocation: false };
  }
}
export function setScanMode(m: ScanMode) {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    // Storage not available: the mode lasts until the page is closed.
  }
}

/** The phone's location for the scan log, only when the user allowed it (never asks by itself). */
export async function currentSpot(): Promise<{ lat: number; lng: number } | null> {
  if (!getScanMode().useLocation || !navigator.geolocation) return null;
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 4000);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(t);
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => {
        clearTimeout(t);
        resolve(null);
      },
      { enableHighAccuracy: false, maximumAge: 120000, timeout: 3500 },
    );
  });
}

/** The query string sent with a scan: purpose, place and location. */
export async function scanParams(purpose?: ScanPurpose) {
  const m = getScanMode();
  const p = new URLSearchParams();
  const why = purpose ?? (m.checkpoint ? 'CHECKPOINT' : 'LOOKUP');
  p.set('purpose', why);
  if (m.place && (m.checkpoint || why !== 'LOOKUP')) p.set('place', m.place.slice(0, 120));
  const spot = await currentSpot();
  if (spot) {
    p.set('lat', String(spot.lat));
    p.set('lng', String(spot.lng));
  }
  return p;
}
