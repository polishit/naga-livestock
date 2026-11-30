/**
 * Outbreak follow-up, done by the system so the office does not have to remember it:
 * - every farm inside a monitoring zone gets a "visit by" date, and its status (to visit, clear,
 *   sick) follows from the field visits and the owners' "How are your animals?" answers;
 * - a zone is "Ready to lift" after the disease's waiting period with no new sick farm or case
 *   (and every farm checked); a staff member then lifts it with one tap;
 * - sick animals found at a farm in a zone open a new suspected case linked to the first one;
 * - a negative case closes by itself after a quiet period.
 */
import {
  atRiskSpecies,
  distanceMeters,
  liftDaysFor,
  type SettingsInput,
  type ZoneFarmStatus,
} from '@livestock/shared';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { ymd } from '../lib/dates';
import { getSettings } from './settings';
import { autoZones, notifyCaseOwner, zoneFarms } from './ownerSide';

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
export const todayIso = () => isoDay(new Date(Date.now() + 8 * 3_600_000)); // Philippine date

type ZoneLike = {
  id: number;
  code: string;
  caseId: number | null;
  disease: string;
  lat: number;
  lng: number;
  radiusM: number;
  createdAt: Date;
  status: string;
};

export interface ZoneFarmProgress {
  farmId: number;
  status: ZoneFarmStatus;
  /** How it was checked: a field visit or the owner's answer */
  checkedBy: 'VISIT' | 'OWNER' | null;
  checkedAt: string | null;
  visitBy: string;
  overdue: boolean;
}

export interface ZoneProgress {
  zoneId: number;
  code: string;
  disease: string;
  visitBy: string;
  farms: ZoneFarmProgress[];
  totals: { farms: number; toVisit: number; overdue: number; clear: number; sick: number };
  /** Days without new sick farms or cases needed before lifting */
  liftDays: number;
  /** The last new sick farm or case (or the day the zone was set) */
  lastEvent: string;
  readyOn: string;
  ready: boolean;
  daysLeft: number;
}

/** The follow-up of one monitoring zone. */
export async function zoneProgress(z: ZoneLike, settings?: SettingsInput): Promise<ZoneProgress> {
  const s = settings ?? (await getSettings());
  const ground = z.caseId
    ? await prisma.diseaseCase.findUnique({
        where: { id: z.caseId },
        select: { farmId: true, species: true },
      })
    : null;
  const farms = (await zoneFarms(z)).filter((f) => f.id !== ground?.farmId);
  const ids = farms.map((f) => f.id);
  const since = isoDay(z.createdAt);
  const visitBy = isoDay(addDays(new Date(`${since}T00:00:00Z`), s.zoneVisitDays));
  const [visits, checks, newCases] = await Promise.all([
    prisma.farmVisit.findMany({
      where: { voidedAt: null, farmId: { in: ids }, date: { gte: new Date(`${since}T00:00:00Z`) } },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      select: { farmId: true, date: true, findings: true },
    }),
    prisma.zoneCheck.findMany({
      where: { zoneId: z.id },
      orderBy: { createdAt: 'desc' },
      select: { farmId: true, status: true, createdAt: true },
    }),
    // New cases of the same disease inside the zone after it was set (linked or not).
    prisma.diseaseCase.findMany({
      where: {
        voidedAt: null,
        disease: z.disease,
        id: z.caseId ? { not: z.caseId } : undefined,
        reportedAt: { gte: new Date(`${since}T00:00:00Z`) },
        lat: { not: null },
      },
      select: { reportedAt: true, lat: true, lng: true },
    }),
  ]);
  const today = todayIso();
  const rows: ZoneFarmProgress[] = farms.map((f) => {
    const v = visits.filter((x) => x.farmId === f.id);
    const c = checks.filter((x) => x.farmId === f.id);
    const sickVisit = v.find((x) => x.findings === 'SICK_ANIMALS');
    const sickCheck = c.find((x) => x.status === 'SICK');
    const okVisit = v.find((x) => x.findings !== 'SICK_ANIMALS');
    const okCheck = c.find((x) => x.status === 'OK');
    let status: ZoneFarmStatus = 'TO_VISIT';
    let checkedBy: ZoneFarmProgress['checkedBy'] = null;
    let checkedAt: string | null = null;
    if (sickVisit || sickCheck) {
      status = 'SICK';
      checkedBy = sickVisit ? 'VISIT' : 'OWNER';
      checkedAt = sickVisit ? ymd(sickVisit.date) : isoDay(sickCheck!.createdAt);
    } else if (okVisit || okCheck) {
      status = 'CLEAR';
      checkedBy = okVisit ? 'VISIT' : 'OWNER';
      checkedAt = okVisit ? ymd(okVisit.date) : isoDay(okCheck!.createdAt);
    }
    return {
      farmId: f.id,
      status,
      checkedBy,
      checkedAt,
      visitBy,
      overdue: status === 'TO_VISIT' && today > visitBy,
    };
  });
  const events = [
    since,
    ...visits.filter((x) => x.findings === 'SICK_ANIMALS').map((x) => ymd(x.date)!),
    ...checks.filter((x) => x.status === 'SICK').map((x) => isoDay(x.createdAt)),
    ...newCases
      .filter((c) => distanceMeters(z.lat, z.lng, c.lat!, c.lng!) <= z.radiusM)
      .map((c) => ymd(c.reportedAt)!),
  ].sort();
  const lastEvent = events[events.length - 1];
  const liftDays = liftDaysFor(z.disease, s);
  const readyOn = isoDay(addDays(new Date(`${lastEvent}T00:00:00Z`), liftDays));
  const toVisit = rows.filter((r) => r.status === 'TO_VISIT').length;
  const daysLeft = Math.max(0, Math.ceil((Date.parse(readyOn) - Date.parse(today)) / DAY));
  return {
    zoneId: z.id,
    code: z.code,
    disease: z.disease,
    visitBy,
    farms: rows,
    totals: {
      farms: rows.length,
      toVisit,
      overdue: rows.filter((r) => r.overdue).length,
      clear: rows.filter((r) => r.status === 'CLEAR').length,
      sick: rows.filter((r) => r.status === 'SICK').length,
    },
    liftDays,
    lastEvent,
    readyOn,
    ready: z.status === 'ACTIVE' && today >= readyOn && toVisit === 0,
    daysLeft,
  };
}

/** The follow-up of every active zone. */
export async function activeZoneProgress() {
  const s = await getSettings();
  const zones = await prisma.monitoringZone.findMany({ where: { status: 'ACTIVE' } });
  return Promise.all(zones.map((z) => zoneProgress(z, s)));
}

/** The active zone a farm is inside for a disease that can infect its livestock. */
export async function zoneOfFarm(farmId: number) {
  const farm = await prisma.farm.findUnique({
    where: { id: farmId },
    select: {
      lat: true,
      lng: true,
      groups: { where: { archived: false, count: { gt: 0 } }, select: { species: true } },
    },
  });
  if (!farm || farm.lat == null || farm.lng == null) return null;
  const zones = await prisma.monitoringZone.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
  });
  for (const z of zones) {
    if (distanceMeters(z.lat, z.lng, farm.lat, farm.lng) > z.radiusM) continue;
    const c = z.caseId ? await prisma.diseaseCase.findUnique({ where: { id: z.caseId } }) : null;
    if (c?.farmId === farmId) continue;
    const risk = atRiskSpecies(z.disease, c?.species);
    const species = farm.groups.map((g) => g.species).find((sp) => risk.includes(sp));
    if (species) return { zone: z, source: c, species };
  }
  return null;
}

/**
 * Sick animals found at a farm during monitoring: open a suspected case for it, linked to the case
 * of the zone (same disease), unless the farm already has an open case of that disease.
 */
export async function openCaseFromSickVisit(
  visit: { id: number; code: string; farmId: number; caseId: number | null; date: Date },
  by?: string | null,
) {
  let source = visit.caseId ? await prisma.diseaseCase.findUnique({ where: { id: visit.caseId } }) : null;
  let species: string | undefined;
  if (source && source.farmId !== visit.farmId) {
    const groups = await prisma.populationGroup.findMany({
      where: { farmId: visit.farmId, archived: false, count: { gt: 0 } },
      select: { species: true },
    });
    const risk = atRiskSpecies(source.disease, source.species);
    species = groups.map((g) => g.species).find((sp) => risk.includes(sp));
  } else {
    const z = await zoneOfFarm(visit.farmId);
    source = z?.source ?? null;
    species = z?.species;
  }
  if (!source || !species || source.farmId === visit.farmId) return null;
  const open = await prisma.diseaseCase.findFirst({
    where: { farmId: visit.farmId, disease: source.disease, closedAt: null, voidedAt: null },
  });
  if (open) return null;
  const farm = await prisma.farm.findUniqueOrThrow({ where: { id: visit.farmId } });
  const actor = by ? `${by} (automatic)` : 'System (automatic)';
  return prisma.$transaction(async (tx) => {
    const created = await tx.diseaseCase.create({
      data: {
        code: tempCode(),
        ownerId: farm.ownerId,
        farmId: farm.id,
        barangay: farm.barangay,
        zone: farm.zone,
        species,
        disease: source!.disease,
        affected: 1,
        deaths: 0,
        reportedAt: visit.date,
        symptoms: `Sick animals found during field visit ${visit.code} (monitoring around ${source!.code}). Update the number affected after the site visit.`,
        clinicalSigns: [],
        reportedBy: by ?? null,
        assignedToId: source!.assignedToId,
        lat: farm.lat,
        lng: farm.lng,
        locationSource: farm.lat != null ? 'Farm Coordinates' : null,
        photoKeys: [],
        relatedCaseId: source!.id,
      },
    });
    const c = await tx.diseaseCase.update({
      where: { id: created.id },
      data: { code: displayCode('CASE', created.id) },
    });
    await tx.caseStatusHistory.create({
      data: {
        caseId: c.id,
        status: 'SUSPECTED',
        note: `Opened automatically: sick animals found during ${visit.code}, near ${source!.code}`,
        byName: actor,
      },
    });
    await logActivity(
      'case',
      c.id,
      'reported',
      `Disease case ${c.code} opened automatically from ${visit.code}`,
      actor,
      tx,
    );
    await logActivity(
      'case',
      source!.id,
      'linked',
      `Linked case ${c.code} opened: sick animals at ${farm.name}`,
      actor,
      tx,
    );
    return c;
  });
}

/**
 * A negative case with no sample waiting closes by itself after the quiet period, unless a
 * measure is still in force or a linked case is still open. The owner is told.
 */
export async function closeQuietNegatives(settings?: SettingsInput) {
  const s = settings ?? (await getSettings());
  const cutoff = addDays(new Date(`${todayIso()}T00:00:00Z`), -s.negativeCloseDays);
  const cases = await prisma.diseaseCase.findMany({
    where: { status: 'NEGATIVE', closedAt: null, voidedAt: null },
    include: {
      labRecords: { where: { voidedAt: null }, select: { result: true, resultDate: true } },
      responses: { where: { voidedAt: null }, select: { status: true, heads: true } },
    },
  });
  let closed = 0;
  for (const c of cases) {
    if (c.labRecords.some((l) => l.result === 'PENDING')) continue;
    if (c.responses.some((r) => r.status !== 'COMPLETED')) continue;
    // The farm's head count must already reflect the deaths (and any culling).
    const culled = c.responses.filter((r) => r.status !== 'PLANNED').reduce((a, r) => a + (r.heads ?? 0), 0);
    if (c.deaths + culled > c.populationReconciled) continue;
    const last = c.labRecords
      .map((l) => l.resultDate)
      .filter((d): d is Date => !!d)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    if (!last || last > cutoff) continue;
    const linkedOpen = await prisma.diseaseCase.count({
      where: { relatedCaseId: c.id, closedAt: null, voidedAt: null },
    });
    if (linkedOpen) continue;
    const actor = 'System (automatic)';
    await prisma.$transaction(async (tx) => {
      await tx.diseaseCase.update({
        where: { id: c.id },
        data: {
          closedAt: new Date(),
          closedBy: actor,
          closureOutcome: 'NOT_CONFIRMED',
          closureNote: `Closed automatically: negative result and no new sick animals for ${s.negativeCloseDays} days.`,
        },
      });
      await tx.caseStatusHistory.create({
        data: {
          caseId: c.id,
          status: c.status,
          note: `Case closed automatically — negative, ${s.negativeCloseDays} days with no new sick animals`,
          byName: actor,
        },
      });
      await logActivity('case', c.id, 'closed', `${c.code} closed automatically (negative)`, actor, tx);
      await notifyCaseOwner(
        tx,
        c.id,
        'CLOSED',
        'The result was negative and no new sick animals were reported.',
      );
    });
    closed++;
  }
  return closed;
}

let lastSweep = 0;
/** The system's periodic follow-up (at most every 10 minutes, when staff use the system). */
export async function outbreakSweep(force = false) {
  if (!force && Date.now() - lastSweep < 10 * 60_000) return;
  lastSweep = Date.now();
  // A confirmed case with a map location always has its monitoring zone (also for older records).
  await autoZones();
  await closeQuietNegatives();
}
