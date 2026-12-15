import { Router } from 'express';
import {
  SERVICE_TYPE_LABELS,
  SERVICE_TYPES,
  type ServiceType,
  vaccinationCreateSchema,
  LARGE_RUMINANT_SERVICES,
  PD_RESULT_LABELS,
  isLargeRuminant,
  type PdResult,
  type VaccinationCreateInput,
} from '@livestock/shared';
import { requireGeoPhoto } from '../services/geoPhotos';
import { prisma, type Prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { assertNotFuture, dateOnly, today, ymd } from '../lib/dates';
import { ah, badRequest, parse, qstr } from '../lib/http';
import { vaccinationCoverage } from '../services/metrics';
import { getSettings } from '../services/settings';
import { useForService } from '../services/supplies';
import { notifyOwner } from '../services/ownerSide';
import { serializeVaccination } from './serializers';

export const vaccinationsRouter = Router();

/** Missed doses stay on the schedule (marked overdue) for this many days after their due date. */
export const OVERDUE_DAYS = 30;

const include = { farm: true, group: true, animal: true } as const;

/**
 * Reminders only for animals still on record: a tagged animal that was sold or died, or a group that
 * was archived, no longer needs its next dose.
 */
export const liveReminder = {
  farm: { archived: false },
  OR: [
    { target: 'GROUP' as const, group: { archived: false } },
    { target: 'ANIMAL' as const, animal: { status: 'ACTIVE' as const } },
  ],
};

/**
 * Recompute which "next dose" reminders are fulfilled for one group or animal and vaccine: a reminder
 * is done when a later dose of the same vaccine was given. Run after a dose is added or voided, so
 * voiding a dose brings back the reminder it had cleared.
 */
export async function refreshReminders(
  tx: Prisma.TransactionClient,
  v: { groupId: number | null; animalId: number | null; vaccine: string | null; serviceType: string },
) {
  // A reminder is for the same service and product (e.g. the next deworming of the same goats).
  const keyOf = (x: { vaccine: string | null; serviceType: string }) =>
    `${x.serviceType}|${(x.vaccine ?? '').trim().toLowerCase()}`;
  const key = keyOf(v);
  const doses = (
    await tx.vaccination.findMany({
      where: { voidedAt: null, ...(v.animalId ? { animalId: v.animalId } : { groupId: v.groupId }) },
      select: { id: true, date: true, nextDate: true, vaccine: true, serviceType: true, reminderDone: true },
    })
  ).filter((x) => keyOf(x) === key);
  for (const x of doses) {
    if (!x.nextDate) continue;
    const done = doses.some(
      (y) =>
        y.id !== x.id &&
        (y.date.getTime() > x.date.getTime() || (y.date.getTime() === x.date.getTime() && y.id > x.id)),
    );
    if (done !== x.reminderDone)
      await tx.vaccination.update({ where: { id: x.id }, data: { reminderDone: done } });
  }
}

vaccinationsRouter.get(
  '/',
  ah(async (req, res) => {
    const barangay = qstr(req.query.barangay);
    const type = qstr(req.query.type);
    const rows = await prisma.vaccination.findMany({
      where: {
        ...(barangay ? { farm: { barangay } } : {}),
        ...(type && (SERVICE_TYPES as readonly string[]).includes(type) ? { serviceType: type } : {}),
      },
      include,
      orderBy: [{ date: 'desc' }, { id: 'asc' }],
    });
    res.json(rows.map(serializeVaccination));
  }),
);

vaccinationsRouter.get(
  '/upcoming',
  ah(async (req, res) => {
    const barangay = qstr(req.query.barangay);
    const settings = await getSettings();
    const days = Number(req.query.days) || settings.vaccinationUpcomingDays;
    const start = today();
    const end = new Date(`${start}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + days);
    // Doses that were due recently but not given are listed first, as overdue.
    const missedSince = new Date(new Date(`${start}T00:00:00Z`).getTime() - OVERDUE_DAYS * 86400_000);
    const rows = await prisma.vaccination.findMany({
      where: {
        voidedAt: null,
        reminderDone: false,
        nextDate: { gte: missedSince, lte: end },
        ...liveReminder,
        ...(barangay ? { farm: { archived: false, barangay } } : {}),
      },
      include,
      orderBy: { nextDate: 'asc' },
    });
    res.json({
      days,
      overdueDays: OVERDUE_DAYS,
      rows: rows.map((v) => ({ ...serializeVaccination(v), overdue: ymd(v.nextDate)! < start })),
    });
  }),
);

vaccinationsRouter.get(
  '/coverage',
  ah(async (req, res) => {
    res.json(
      await vaccinationCoverage({
        barangay: qstr(req.query.barangay),
        species: qstr(req.query.species),
        from: qstr(req.query.from),
        to: qstr(req.query.to),
      }),
    );
  }),
);

/**
 * Saves one service record (vaccination, deworming, …) with every check the form has. Used by the
 * Record Service form and by Scan & Serve (one record per scanned animal).
 */
export async function createServiceRecord(d: VaccinationCreateInput, by?: string | null) {
  assertNotFuture({ date: d.date });
  const farm = await prisma.farm.findUnique({ where: { id: d.farmId } });
  if (!farm) throw badRequest('Validation failed', { fieldErrors: { farmId: ['Select a farm'] } });
  if (farm.archived)
    throw badRequest('Validation failed', { fieldErrors: { farmId: ['This farm is archived'] } });
  await requireGeoPhoto(d.photoKeys, 'this service');
  let species: string;
  let count = d.count;
  if (d.target === 'GROUP') {
    const g = await prisma.populationGroup.findUnique({ where: { id: d.groupId! } });
    if (!g || g.farmId !== farm.id || g.archived)
      throw badRequest('Validation failed', { fieldErrors: { groupId: ['Group is not on this farm'] } });
    if (count > g.count)
      throw badRequest('Validation failed', {
        fieldErrors: { count: [`Group ${g.code} only has ${g.count} head`] },
      });
    species = g.species;
  } else {
    const a = await prisma.animal.findUnique({ where: { id: d.animalId! }, include: { group: true } });
    if (!a || a.group.farmId !== farm.id)
      throw badRequest('Validation failed', { fieldErrors: { groupId: ['Animal is not on this farm'] } });
    if (a.status !== 'ACTIVE')
      throw badRequest('Validation failed', {
        fieldErrors: { animalId: [`${a.code} is ${a.status.toLowerCase()} and cannot be vaccinated`] },
      });
    species = a.species;
    count = 1;
  }
  // Pregnancy diagnosis and insemination are for cattle and carabao.
  if (LARGE_RUMINANT_SERVICES.includes(d.serviceType) && !isLargeRuminant(species))
    throw badRequest('Validation failed', {
      fieldErrors: {
        [d.target === 'GROUP' ? 'groupId' : 'animalId']: [
          `${SERVICE_TYPE_LABELS[d.serviceType]} is for cattle and carabao only`,
        ],
      },
    });
  if (d.nextDate && d.date && d.nextDate <= d.date) {
    throw badRequest('Validation failed', {
      fieldErrors: { nextDate: ['Next schedule must be after the service date'] },
    });
  }
  return prisma.$transaction(async (tx) => {
    const created = await tx.vaccination.create({
      data: {
        code: tempCode(),
        farmId: farm.id,
        target: d.target,
        groupId: d.target === 'GROUP' ? d.groupId! : null,
        animalId: d.target === 'ANIMAL' ? d.animalId! : null,
        species,
        count,
        serviceType: d.serviceType,
        serviceOther: d.serviceType === 'OTHER' ? (d.serviceOther ?? null) : null,
        vaccine: d.vaccine ?? null,
        result: d.serviceType === 'PREGNANCY_DIAGNOSIS' ? (d.result ?? null) : null,
        date: dateOnly(d.date ?? today())!,
        nextDate: dateOnly(d.nextDate) ?? null,
        doseNumber: d.doseNumber,
        batch: d.batch ?? null,
        administeredBy: d.administeredBy ?? by ?? null,
        remarks: d.remarks ?? null,
        photoKeys: d.photoKeys?.length ? d.photoKeys : undefined,
      },
    });
    const vv = await tx.vaccination.update({
      where: { id: created.id },
      data: { code: displayCode('SRV', created.id) },
    });
    // This dose fulfils earlier "next dose" reminders for the same group/animal and vaccine
    // (and if it was back-dated before a dose already given, it needs no reminder itself).
    await refreshReminders(tx, vv);
    // The product used comes out of the Inventory (oldest expiry first).
    const supply = await useForService(tx, vv, by);
    const what = SERVICE_TYPE_LABELS[vv.serviceType as ServiceType] ?? 'Service';
    await logActivity(
      'farm',
      farm.id,
      'vaccination',
      `${what}${vv.vaccine ? ` (${vv.vaccine})` : ''}${vv.result ? ` — ${PD_RESULT_LABELS[vv.result as PdResult]}` : ''}: ${count} ${species} at ${farm.name}`,
      by,
      tx,
    );
    if (d.target === 'ANIMAL')
      await logActivity(
        'animal',
        d.animalId!,
        'vaccination',
        `${what}${vv.vaccine ? `: ${vv.vaccine}` : ''}${vv.result ? ` — ${PD_RESULT_LABELS[vv.result as PdResult]}` : ''}${vv.serviceType === 'VACCINATION' ? ` (dose ${vv.doseNumber})` : ''}`,
        by,
        tx,
      );
    // Served: the tagged animal was seen today.
    if (d.target === 'ANIMAL' && d.animalId)
      await tx.animal.update({ where: { id: d.animalId }, data: { lastSeenAt: new Date() } });
    const closedRequest = await closeMatchingRequest(tx, vv, farm.name, by);
    return { ...vv, supplyWarning: supply?.warning ?? null, closedRequest };
  });
}

/**
 * Recording a service for a farm closes the owner's open request for the same service (approved,
 * or scheduled on or before the day it was given), so staff do not also have to press "Mark
 * Completed". The owner is told, as when staff complete it. Returns the request's code.
 */
async function closeMatchingRequest(
  tx: Prisma.TransactionClient,
  v: { farmId: number; serviceType: string; species: string; date: Date },
  farmName: string,
  by?: string | null,
): Promise<string | null> {
  const found = await tx.serviceRequest.findMany({
    where: {
      farmId: v.farmId,
      serviceType: v.serviceType,
      OR: [{ species: null }, { species: v.species }],
      AND: [
        {
          OR: [
            { status: 'APPROVED' },
            { status: { in: ['SCHEDULED', 'ONGOING'] }, scheduledDate: { lte: v.date } },
          ],
        },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });
  // The best match: a visit booked for this day (or earlier) before one only approved, and the
  // same animal before a request that named none.
  const rank = (x: (typeof found)[number]) =>
    (x.status === 'APPROVED' ? 2 : 0) + (x.species === v.species ? 0 : 1);
  const r = found.sort((a, b) => rank(a) - rank(b))[0];
  if (!r) return null;
  await tx.serviceRequest.update({
    where: { id: r.id },
    data: { status: 'DONE', completedAt: new Date(), handledBy: by ?? r.handledBy },
  });
  const what = SERVICE_TYPE_LABELS[r.serviceType as ServiceType] ?? 'Service';
  const body = `Your request (${r.code}) for ${farmName} is completed. Please confirm in the app that you received it.`;
  await logActivity('serviceRequest', r.id, 'done', `${body} (closed when the service was recorded)`, by, tx);
  await notifyOwner(r.ownerId, { type: 'VACCINATION', title: `${what} completed`, body, link: '/app/vaccination' }, tx);
  return r.code;
}

vaccinationsRouter.post(
  '/',
  ah(async (req, res) => {
    const d = parse(vaccinationCreateSchema, req.body);
    const v = await createServiceRecord(d, req.user?.name);
    res.status(201).json(v);
  }),
);
