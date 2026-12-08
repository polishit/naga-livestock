import { atRiskSpecies, distanceMeters, fmtDate, type ScanContext } from '@livestock/shared';
import { prisma } from '../db';
import { ymd } from '../lib/dates';
import { notifyOwner } from './ownerSide';
import { getSettings } from './settings';

/**
 * Livestock monitoring by scanning: the scan log, warnings shown when an animal is scanned
 * (missing, in a quarantine area, dead or sold), and animals not seen for a long time.
 */

export interface ScanAlert {
  level: 'danger' | 'warning';
  kind: 'MISSING' | 'QUARANTINE' | 'STATUS';
  text: string;
}

const STATUS_WORD: Record<string, string> = {
  DECEASED: 'recorded as dead',
  SOLD: 'recorded as sold',
  SLAUGHTERED: 'recorded as slaughtered',
  VOIDED: 'a voided record',
};

/** Warnings for a scanned animal: reported missing, on a farm in a quarantine area, or not active. */
export async function scanAlerts(animalId: number): Promise<ScanAlert[]> {
  const a = await prisma.animal.findUnique({
    where: { id: animalId },
    include: { group: { include: { farm: { include: { owner: true } } } } },
  });
  if (!a) return [];
  const farm = a.group.farm;
  const out: ScanAlert[] = [];
  if (a.status === 'MISSING') {
    const r = await prisma.missingReport.findFirst({
      where: { animalId: a.id, status: 'MISSING' },
      orderBy: { id: 'desc' },
    });
    out.push({
      level: 'danger',
      kind: 'MISSING',
      text: `REPORTED MISSING${r ? ` (${r.code}, since ${fmtDate(ymd(r.lastSeenAt)!)})` : ''}. Hold the animal and call the owner, ${farm.owner.fullName}${farm.owner.contact ? ` (${farm.owner.contact})` : ''}, or the City Veterinary Office.`,
    });
  } else if (STATUS_WORD[a.status]) {
    out.push({
      level: 'warning',
      kind: 'STATUS',
      text: `This animal is ${STATUS_WORD[a.status]}. The tag may have been reused or moved: check it.`,
    });
  }
  // A farm with an open disease case, or inside an active monitoring (quarantine) zone for a
  // disease this species can catch: the animal should not be moved.
  const open = await prisma.diseaseCase.findFirst({
    where: { farmId: farm.id, closedAt: null, voidedAt: null, status: { not: 'NEGATIVE' } },
    orderBy: { id: 'desc' },
  });
  if (open && atRiskSpecies(open.disease, open.species).includes(a.species)) {
    out.push({
      level: 'danger',
      kind: 'QUARANTINE',
      text: `MOVEMENT NOT ALLOWED: the farm has an open ${open.disease} case (${open.code}).`,
    });
  } else if (farm.lat != null && farm.lng != null) {
    const zones = await prisma.monitoringZone.findMany({ where: { status: 'ACTIVE' } });
    const z = zones.find(
      (z) =>
        atRiskSpecies(z.disease).includes(a.species) &&
        distanceMeters(z.lat, z.lng, farm.lat!, farm.lng!) <= z.radiusM,
    );
    if (z)
      out.push({
        level: 'danger',
        kind: 'QUARANTINE',
        text: `MOVEMENT NOT ALLOWED: the farm is inside the ${z.disease} monitoring zone ${z.code} (${z.barangay}, ${z.radiusM} m).`,
      });
  }
  return out;
}

/**
 * Keeps a scan in the log, marks the animal as seen, and tells the owner when their missing
 * animal is scanned somewhere (once a day).
 */
export async function logScan(
  r: { found: string; code: string; animalId?: number | null; ownerId?: number | null; alerts?: ScanAlert[] },
  ctx: Partial<ScanContext>,
  user?: { id?: number; name?: string } | null,
  auditId?: number,
) {
  const alert =
    r.alerts
      ?.map((a) => a.text)
      .join(' | ')
      .slice(0, 300) || null;
  const ev = await prisma.scanEvent.create({
    data: {
      code: r.code.slice(0, 60),
      found: r.found,
      animalId: r.animalId ?? null,
      ownerId: r.ownerId ?? null,
      purpose: ctx.purpose ?? 'LOOKUP',
      place: ctx.place ?? null,
      lat: ctx.lat ?? null,
      lng: ctx.lng ?? null,
      auditId: auditId ?? null,
      alert,
      byName: user?.name ?? null,
      byUserId: user?.id ?? null,
    },
  });
  if (r.animalId) {
    await prisma.animal.update({ where: { id: r.animalId }, data: { lastSeenAt: ev.at } });
    if (r.alerts?.some((a) => a.kind === 'MISSING')) {
      const a = await prisma.animal.findUnique({
        where: { id: r.animalId },
        include: { group: { include: { farm: true } } },
      });
      if (a) {
        const where = ctx.place ? ` at ${ctx.place}` : '';
        await notifyOwner(a.group.farm.ownerId, {
          type: 'MISSING',
          title: `Your missing ${a.species.toLowerCase()} ${a.code} was scanned`,
          body: `The City Veterinary Office scanned its tag${where} on ${fmtDate(ymd(ev.at)!)}. Please call the office.`,
          link: '/app/missing',
          refKey: `missing-scan-${a.id}-${ymd(ev.at)}`,
        });
      }
    }
  }
  return ev;
}

/** Tagged animals not scanned, served or registered for the set number of days. */
export async function unaccounted() {
  const s = await getSettings();
  const days = s.unaccountedDays ?? 180;
  const cutoff = new Date(Date.now() - days * 86400000);
  const rows = await prisma.animal.findMany({
    where: { status: 'ACTIVE', OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: cutoff } }] },
    include: { group: { include: { farm: { include: { owner: true } } } } },
    orderBy: [{ lastSeenAt: 'asc' }, { id: 'asc' }],
    take: 2000,
  });
  return {
    days,
    animals: rows.map((a) => ({
      id: a.id,
      code: a.code,
      earTag: a.earTag,
      species: a.species,
      sex: a.sex,
      lastSeenAt: a.lastSeenAt,
      daysAgo: a.lastSeenAt ? Math.floor((Date.now() - a.lastSeenAt.getTime()) / 86400000) : null,
      farmId: a.group.farm.id,
      farmName: a.group.farm.name,
      barangay: a.group.farm.barangay,
      ownerId: a.group.farm.owner.id,
      ownerName: a.group.farm.owner.fullName,
      ownerContact: a.group.farm.owner.contact,
    })),
  };
}

/** The scan log of one animal (newest first). */
export async function scansOf(animalId: number, take = 30) {
  const rows = await prisma.scanEvent.findMany({
    where: { animalId },
    orderBy: { at: 'desc' },
    take,
  });
  return rows.map((e) => ({
    id: e.id,
    at: e.at,
    purpose: e.purpose,
    place: e.place,
    lat: e.lat,
    lng: e.lng,
    by: e.byName,
    alert: e.alert,
  }));
}
