/**
 * Geotag camera: takes or reads a photo, records where and when it was taken, prints that on the
 * photo (like GPS Map Camera) and writes it into the JPEG so the server can keep it.
 */
import exifr from 'exifr';
import { GEO_MARKER, distanceMeters, type GeoSource, type GeoTag } from '@livestock/shared';

export interface GeoInfo {
  lat: number;
  lng: number;
  /** GPS accuracy in metres (unknown for some GPS Map Camera photos) */
  acc: number | null;
  /** When the photo was taken */
  at: Date;
  src: GeoSource;
}

/** A stamped geotag photo ready to upload, with its location for the preview. */
export interface GeoPhotoFile {
  file: File;
  info: GeoInfo;
  barangay: string | null;
  preview: string;
}

/** Location and time saved inside a photo by a GPS camera app (EXIF). */
export async function readPhotoGps(
  file: Blob,
): Promise<{ lat: number; lng: number; acc: number | null; at: Date | null } | null> {
  try {
    const t = await exifr.parse(file, { gps: true, exif: true, tiff: true, pick: undefined });
    if (!t || typeof t.latitude !== 'number' || typeof t.longitude !== 'number') return null;
    if (!Number.isFinite(t.latitude) || !Number.isFinite(t.longitude)) return null;
    if (t.latitude === 0 && t.longitude === 0) return null;
    const at = t.DateTimeOriginal ?? t.CreateDate ?? t.GPSDateStamp ?? null;
    const acc = typeof t.GPSHPositioningError === 'number' ? Math.round(t.GPSHPositioningError) : null;
    return { lat: t.latitude, lng: t.longitude, acc, at: at instanceof Date ? at : null };
  } catch {
    return null;
  }
}

/**
 * The phone's current location. Keeps listening for a few seconds and returns the most accurate
 * reading, because the first GPS reading is often rough.
 */
export function currentPosition(waitMs = 6000): Promise<{ lat: number; lng: number; acc: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This device cannot give its location.'));
      return;
    }
    let best: GeolocationPosition | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(id);
      clearTimeout(timer);
      clearTimeout(settle);
      if (best)
        resolve({
          lat: best.coords.latitude,
          lng: best.coords.longitude,
          acc: Math.round(best.coords.accuracy),
        });
      else reject(new Error('Could not get the location. Turn on Location and go outside, then try again.'));
    };
    let settle: ReturnType<typeof setTimeout> | undefined;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
        if (p.coords.accuracy <= 10)
          finish(); // good enough
        // After the first reading, wait a little for a more accurate one.
        else settle ??= setTimeout(finish, waitMs);
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) {
          done = true;
          clearTimeout(timer);
          navigator.geolocation.clearWatch(id);
          reject(
            new Error('Location is blocked for this site. Allow Location in the browser, then try again.'),
          );
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    // No reading at all within 25 seconds: give up.
    const timer = setTimeout(finish, 25000);
  });
}

/* ---------- barangay from the city's boundaries (works offline once loaded) ---------- */

let shapes: GeoJSON.FeatureCollection | null = null;
async function loadShapes() {
  if (shapes) return shapes;
  try {
    const r = await fetch('/geo/naga-barangays.geojson');
    if (r.ok) shapes = await r.json();
  } catch {
    /* offline: no barangay name on the stamp */
  }
  return shapes;
}
function inRing(lng: number, lat: number, ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** The barangay of a point, or null outside Naga City. */
export async function barangayAt(lat: number, lng: number): Promise<string | null> {
  const fc = await loadShapes();
  for (const f of fc?.features ?? []) {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    if (
      polys.some(
        (p) =>
          inRing(lng, lat, p[0] as number[][]) && !p.slice(1).some((h) => inRing(lng, lat, h as number[][])),
      )
    )
      return String(f.properties?.name ?? '') || null;
  }
  return null;
}

/* ---------- the stamp ---------- */

const MAX_SIDE = 1600;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** "13.623451° N, 123.187654° E" */
export function fmtCoords(lat: number, lng: number) {
  return `${Math.abs(lat).toFixed(6)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(6)}° ${lng >= 0 ? 'E' : 'W'}`;
}

/** "Sun, 29 Nov 2026 · 9:14 AM GMT+08:00" */
export function fmtStampTime(d: Date) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = d.getHours();
  const off = -d.getTimezoneOffset();
  const tz = `GMT${off >= 0 ? '+' : '-'}${pad2(Math.floor(Math.abs(off) / 60))}:${pad2(Math.abs(off) % 60)}`;
  return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()} · ${h % 12 || 12}:${pad2(
    d.getMinutes(),
  )} ${h < 12 ? 'AM' : 'PM'} ${tz}`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Insert the geotag as a JPEG comment segment right after the start marker. */
function withGeoComment(jpeg: ArrayBuffer, tag: GeoTag): Uint8Array {
  const text = new TextEncoder().encode(GEO_MARKER + JSON.stringify(tag));
  const src = new Uint8Array(jpeg);
  const seg = new Uint8Array(4 + text.length);
  seg[0] = 0xff;
  seg[1] = 0xfe;
  seg[2] = ((text.length + 2) >> 8) & 0xff;
  seg[3] = (text.length + 2) & 0xff;
  seg.set(text, 4);
  const out = new Uint8Array(src.length + seg.length);
  out.set(src.subarray(0, 2), 0);
  out.set(seg, 2);
  out.set(src.subarray(2), 2 + seg.length);
  return out;
}

/**
 * Print the location on the photo (bottom panel, like GPS Map Camera) and save it as a JPEG that
 * carries the geotag.
 */
export async function stampPhoto(
  source: Blob,
  info: GeoInfo,
  opts: { title?: string | null; barangay?: string | null; farmId?: number | null; context?: string | null },
): Promise<File> {
  const bmp = await createImageBitmap(source);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();

  // Sizes follow the photo's shorter side so the stamp reads the same on any photo.
  const u = Math.min(w, h) / 100;
  const m = 2.2 * u; // outer margin
  const pw = w - 2 * m;
  const line = 3.7 * u;
  const titleSize = 3.6 * u;
  const textSize = 2.8 * u;
  const lines = [
    [
      opts.barangay ? `Brgy. ${opts.barangay}, Naga City, Camarines Sur` : 'Naga City, Camarines Sur',
      textSize,
      '500',
    ],
    [
      `Lat ${info.lat.toFixed(6)}°  Long ${info.lng.toFixed(6)}°${info.acc != null ? `  ±${info.acc} m` : ''}`,
      textSize,
      '500',
    ],
    [fmtStampTime(info.at), textSize, '500'],
  ] as const;
  const ph = 2.6 * u + titleSize * 1.25 + lines.length * line + 1.6 * u;
  const py = h - m - ph;

  ctx.fillStyle = 'rgba(10, 22, 16, 0.72)';
  roundRect(ctx, m, py, pw, ph, 1.6 * u);
  ctx.fill();

  // Pin badge
  const bx = m + 2.4 * u;
  const bs = 8.5 * u;
  const by = py + (ph - bs) / 2;
  ctx.fillStyle = '#1f6b45';
  roundRect(ctx, bx, by, bs, bs, 1.4 * u);
  ctx.fill();
  const cx = bx + bs / 2;
  const cy = by + bs * 0.42;
  const r = bs * 0.22;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 0.85, Math.PI * 0.15);
  ctx.lineTo(cx, by + bs * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#1f6b45';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Text
  const tx = bx + bs + 2.4 * u;
  const maxW = m + pw - tx - 2 * u;
  ctx.textBaseline = 'top';
  let y = py + 2.2 * u;
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${titleSize}px 'Plus Jakarta Sans Variable', system-ui, sans-serif`;
  ctx.fillText(opts.title || 'City Veterinary Office · Naga City', tx, y, maxW);
  y += titleSize * 1.25 + 0.6 * u;
  for (const [text, size, weight] of lines) {
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `${weight} ${size}px 'Plus Jakarta Sans Variable', system-ui, sans-serif`;
    ctx.fillText(text, tx, y, maxW);
    y += line;
  }
  // Source mark, top right of the panel
  ctx.font = `600 ${2.1 * u}px 'Plus Jakarta Sans Variable', system-ui, sans-serif`;
  ctx.fillStyle = '#f5c542';
  ctx.textAlign = 'right';
  ctx.fillText(info.src === 'GPS_APP' ? 'GPS PHOTO' : 'GEOTAG', m + pw - 2 * u, py + 2.2 * u);
  ctx.textAlign = 'left';

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  if (!blob) throw new Error('Could not save the photo');
  const tag: GeoTag = {
    lat: +info.lat.toFixed(7),
    lng: +info.lng.toFixed(7),
    acc: info.acc,
    at: info.at.toISOString(),
    src: info.src,
    ctx: opts.context ?? opts.title ?? null,
    farmId: opts.farmId ?? null,
  };
  const bytes = withGeoComment(await blob.arrayBuffer(), tag);
  const stamp = `${info.at.getFullYear()}${pad2(info.at.getMonth() + 1)}${pad2(info.at.getDate())}-${pad2(
    info.at.getHours(),
  )}${pad2(info.at.getMinutes())}${pad2(info.at.getSeconds())}`;
  return new File([bytes as BlobPart], `geotag-${stamp}.jpg`, { type: 'image/jpeg' });
}

/** Distance of a point from a farm pin, or null when the farm has no pin. */
export function distanceFrom(
  info: { lat: number; lng: number },
  farm?: { lat?: number | string | null; lng?: number | string | null } | null,
): number | null {
  if (!farm || farm.lat == null || farm.lng == null || farm.lat === '' || farm.lng === '') return null;
  return Math.round(distanceMeters(info.lat, info.lng, Number(farm.lat), Number(farm.lng)));
}
