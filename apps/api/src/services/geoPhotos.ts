import { GEO_MARKER, GEO_SOURCES, distanceMeters, type GeoTag } from '@livestock/shared';
import { prisma } from '../db';
import { badRequest } from '../lib/http';
import { getSettings } from './settings';

/**
 * Read the geotag the camera wrote into a JPEG (a comment segment "NAGAGEO:{json}").
 * Returns null for other files or photos without a valid location.
 */
export function readGeoTag(buf: Buffer): GeoTag | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // image data starts: no more headers
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xfe) {
      const text = buf.subarray(i + 4, i + 2 + len).toString('utf8');
      if (text.startsWith(GEO_MARKER)) {
        try {
          const t = JSON.parse(text.slice(GEO_MARKER.length)) as Partial<GeoTag>;
          const ok =
            typeof t.lat === 'number' &&
            typeof t.lng === 'number' &&
            Math.abs(t.lat) <= 90 &&
            Math.abs(t.lng) <= 180 &&
            (GEO_SOURCES as readonly string[]).includes(String(t.src));
          return ok ? (t as GeoTag) : null;
        } catch {
          return null;
        }
      }
    }
    i += 2 + len;
  }
  return null;
}

/** Keep where and when an uploaded photo was taken, with its distance from the farm's pin. */
export async function saveGeoPhoto(key: string, tag: GeoTag, uploadedBy?: string | null) {
  let distanceM: number | null = null;
  const farmId = Number.isInteger(tag.farmId) && tag.farmId! > 0 ? tag.farmId! : null;
  if (farmId) {
    const farm = await prisma.farm.findUnique({ where: { id: farmId }, select: { lat: true, lng: true } });
    if (farm?.lat != null && farm.lng != null)
      distanceM = Math.round(distanceMeters(tag.lat, tag.lng, Number(farm.lat), Number(farm.lng)));
  }
  const at = tag.at ? new Date(tag.at) : null;
  await prisma.geoPhoto.upsert({
    where: { key },
    update: {},
    create: {
      key,
      lat: tag.lat,
      lng: tag.lng,
      accuracyM: tag.acc != null ? Math.round(tag.acc) : null,
      takenAt: at && !Number.isNaN(at.getTime()) ? at : null,
      source: tag.src,
      context: tag.ctx ? String(tag.ctx).slice(0, 160) : null,
      farmId,
      distanceM,
      uploadedBy: uploadedBy ?? null,
    },
  });
}

/** Where and when each photo was taken (photos without a geotag are left out). */
export async function geoPhotosFor(keys: string[]) {
  if (!keys.length) return [];
  const rows = await prisma.geoPhoto.findMany({ where: { key: { in: keys } } });
  return rows.map((g) => ({
    key: g.key,
    lat: g.lat,
    lng: g.lng,
    accuracyM: g.accuracyM,
    takenAt: g.takenAt,
    source: g.source,
    context: g.context,
    farmId: g.farmId,
    distanceM: g.distanceM,
  }));
}

/** Photo keys from a JSON column. */
export const keysOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((k) => typeof k === 'string') : [];

/**
 * Field visits, services and finished vaccination activities need at least one geotag photo when
 * the office turned that on in Settings.
 */
export async function requireGeoPhoto(keys: string[] | undefined | null, what: string) {
  const { requireGeoPhoto: required } = await getSettings();
  if (!required) return;
  const list = keys ?? [];
  const tagged = list.length
    ? await prisma.geoPhoto.count({ where: { key: { in: list }, lat: { not: null } } })
    : 0;
  if (!tagged)
    throw badRequest('Validation failed', {
      fieldErrors: {
        photoKeys: [
          list.length
            ? `The photo has no location. Take it with the geotag camera to record ${what}.`
            : `Take a geotag photo to record ${what}.`,
        ],
      },
    });
}
