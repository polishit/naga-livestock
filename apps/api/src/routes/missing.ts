import { Router } from 'express';
import {
  MISSING_STATUS_LABELS,
  fmtChip,
  fmtDate,
  missingReportSchema,
  missingUpdateSchema,
  type MissingReportInput,
  type MissingStatus,
} from '@livestock/shared';
import { prisma, type Prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { assertNotFuture, dateOnly, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse, qstr } from '../lib/http';
import { notifyOwner } from '../services/ownerSide';
import { adjustGroupCount } from './population';

/** Missing livestock (Reports, Assistance & Monitoring): reported, matched with found animals, closed. */
export const missingRouter = Router();
type Tx = Prisma.TransactionClient;

export async function serializeMissing(rows: any[]) {
  const ownerIds = [...new Set(rows.map((r) => r.ownerId))];
  const farmIds = [...new Set(rows.map((r) => r.farmId).filter(Boolean))];
  const animalIds = [...new Set(rows.map((r) => r.animalId).filter(Boolean))];
  const [owners, farms, animals] = await Promise.all([
    prisma.owner.findMany({
      where: { id: { in: ownerIds } },
      select: { id: true, fullName: true, contact: true },
    }),
    prisma.farm.findMany({ where: { id: { in: farmIds } }, select: { id: true, name: true } }),
    prisma.animal.findMany({ where: { id: { in: animalIds } }, include: { chip: true } }),
  ]);
  return rows.map((r) => {
    const a = animals.find((x) => x.id === r.animalId);
    return {
      id: r.id,
      code: r.code,
      status: r.status as MissingStatus,
      statusLabel: MISSING_STATUS_LABELS[r.status as MissingStatus] ?? r.status,
      species: r.species,
      heads: r.heads,
      description: r.description,
      lastSeenAt: ymd(r.lastSeenAt),
      lastSeenPlace: r.lastSeenPlace,
      barangay: r.barangay,
      photoKeys: (r.photoKeys as string[] | null) ?? [],
      foundAt: ymd(r.foundAt),
      foundNote: r.foundNote,
      strayId: r.strayId,
      reportedVia: r.reportedVia,
      createdAt: r.createdAt,
      owner: owners.find((o) => o.id === r.ownerId) ?? null,
      farm: farms.find((f) => f.id === r.farmId) ?? null,
      animal: a
        ? { id: a.id, code: a.code, earTag: a.earTag, chip: a.chip ? fmtChip(a.chip.number) : null }
        : null,
    };
  });
}

/** Saves a missing report. A tagged animal is marked missing (one head less in its herd). */
export async function createMissing(
  d: MissingReportInput & { ownerId: number },
  via: 'OWNER_APP' | 'OFFICE',
  by?: string | null,
) {
  assertNotFuture({ lastSeenAt: d.lastSeenAt });
  const farm = await prisma.farm.findFirst({ where: { id: d.farmId, ownerId: d.ownerId } });
  if (!farm)
    throw badRequest('Validation failed', { fieldErrors: { farmId: ['Select one of the owner’s farms'] } });
  const animal = d.animalId
    ? await prisma.animal.findFirst({ where: { id: d.animalId, group: { farmId: farm.id } } })
    : null;
  if (d.animalId && !animal)
    throw badRequest('Validation failed', { fieldErrors: { animalId: ['This animal is not on the farm'] } });
  if (animal && animal.status !== 'ACTIVE')
    throw badRequest('Validation failed', {
      fieldErrors: { animalId: [`${animal.code} is already recorded as ${animal.status.toLowerCase()}`] },
    });
  if (animal) {
    const open = await prisma.missingReport.findFirst({ where: { animalId: animal.id, status: 'MISSING' } });
    if (open) throw badRequest(`${animal.code} is already reported missing (${open.code}).`);
  }
  return prisma.$transaction(async (tx) => {
    const c = await tx.missingReport.create({
      data: {
        code: tempCode(),
        ownerId: d.ownerId,
        farmId: farm.id,
        animalId: animal?.id ?? null,
        species: animal?.species ?? d.species,
        heads: animal ? 1 : d.heads,
        description: d.description ?? null,
        lastSeenAt: dateOnly(d.lastSeenAt)!,
        lastSeenPlace: d.lastSeenPlace,
        barangay: farm.barangay,
        photoKeys: d.photoKeys ?? [],
        reportedVia: via,
        createdBy: by ?? null,
      },
    });
    const m = await tx.missingReport.update({
      where: { id: c.id },
      data: { code: displayCode('MIS', c.id) },
    });
    if (animal) {
      await tx.animal.update({ where: { id: animal.id }, data: { status: 'MISSING' } });
      await adjustGroupCount(tx, animal.groupId, -1, `${animal.code} reported missing (${m.code})`, by);
      await logActivity('animal', animal.id, 'missing', `Reported missing (${m.code})`, by, tx);
    }
    await logActivity(
      'farm',
      farm.id,
      'missing',
      `${m.code}: ${m.heads} ${m.species} missing since ${fmtDate(ymd(m.lastSeenAt))}, last seen at ${m.lastSeenPlace}`,
      by,
      tx,
    );
    return m;
  });
}

/** Marks a report found (the tagged animal is active again) or closed, and tells the owner. */
export async function settleMissing(
  tx: Tx,
  id: number,
  d: { status: 'FOUND' | 'CLOSED'; date: string; note?: string | null; strayId?: number | null },
  by?: string | null,
) {
  const m = await tx.missingReport.findUnique({ where: { id } });
  if (!m) throw notFound('Missing report');
  if (m.status !== 'MISSING') throw badRequest(`${m.code} is already ${m.status.toLowerCase()}.`);
  if (d.date < ymd(m.lastSeenAt)!)
    throw badRequest('Validation failed', {
      fieldErrors: { date: [`It was last seen ${fmtDate(ymd(m.lastSeenAt))}. Choose that day or later.`] },
    });
  const u = await tx.missingReport.update({
    where: { id },
    data: {
      status: d.status,
      foundAt: dateOnly(d.date),
      foundNote: d.note ?? null,
      strayId: d.strayId ?? m.strayId,
    },
  });
  if (m.animalId && d.status === 'FOUND') {
    const a = await tx.animal.findUnique({ where: { id: m.animalId }, include: { group: true } });
    if (a && a.status === 'MISSING' && !a.group.archived) {
      await tx.animal.update({ where: { id: a.id }, data: { status: 'ACTIVE' } });
      await adjustGroupCount(tx, a.groupId, 1, `${a.code} found (${m.code})`, by);
      await logActivity('animal', a.id, 'found', `Found (${m.code})`, by, tx);
    }
  }
  await notifyOwner(
    m.ownerId,
    {
      type: 'MISSING',
      title: d.status === 'FOUND' ? `Your missing ${m.species.toLowerCase()} was found` : `${m.code} closed`,
      body:
        d.status === 'FOUND'
          ? `The City Veterinary Office found your ${m.species.toLowerCase()} (${m.code}).${d.note ? ` ${d.note}` : ''} Call or visit the office to get it back.`
          : `Your missing-animal report ${m.code} was closed: ${d.note}`,
      link: '/app/missing',
      refKey: `missing-${m.id}-${d.status}`,
    },
    tx,
  );
  return u;
}

/**
 * Open reports a found animal may belong to: its chip or ear tag first, then the same kind of
 * livestock missing in the same barangay in the last 60 days.
 */
export async function possibleMatches(opts: { animalId?: number | null; species: string; barangay: string }) {
  if (opts.animalId) {
    const exact = await prisma.missingReport.findMany({
      where: { animalId: opts.animalId, status: 'MISSING' },
    });
    if (exact.length) return { exact: true, rows: await serializeMissing(exact) };
  }
  const since = new Date(Date.now() - 60 * 86400_000);
  const rows = await prisma.missingReport.findMany({
    where: { status: 'MISSING', species: opts.species, lastSeenAt: { gte: since } },
    orderBy: { lastSeenAt: 'desc' },
  });
  const sorted = [
    ...rows.filter((r) => r.barangay === opts.barangay),
    ...rows.filter((r) => r.barangay !== opts.barangay),
  ];
  return { exact: false, rows: await serializeMissing(sorted.slice(0, 10)) };
}

missingRouter.get(
  '/',
  ah(async (req, res) => {
    const status = qstr(req.query.status);
    const rows = await prisma.missingReport.findMany({
      where: status ? { status } : {},
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
    });
    res.json(await serializeMissing(rows));
  }),
);

missingRouter.get(
  '/matches',
  ah(async (req, res) => {
    const species = qstr(req.query.species);
    const barangay = qstr(req.query.barangay);
    if (!species || !barangay) throw badRequest('Give the species and barangay');
    res.json(await possibleMatches({ animalId: Number(req.query.animalId) || null, species, barangay }));
  }),
);

missingRouter.post(
  '/',
  ah(async (req, res) => {
    const d = parse(missingReportSchema, req.body);
    if (!d.ownerId) throw badRequest('Validation failed', { fieldErrors: { ownerId: ['Select the owner'] } });
    const m = await createMissing({ ...d, ownerId: d.ownerId }, 'OFFICE', req.user?.name);
    res.status(201).json(m);
  }),
);

missingRouter.post(
  '/:id/status',
  ah(async (req, res) => {
    const d = parse(missingUpdateSchema, req.body);
    assertNotFuture({ date: d.date });
    const u = await prisma.$transaction((tx) => settleMissing(tx, idParam(req), d, req.user?.name));
    await logActivity(
      'missing',
      u.id,
      d.status.toLowerCase(),
      `${u.code} ${d.status === 'FOUND' ? 'found' : 'closed'}`,
      req.user?.name,
    );
    res.json(u);
  }),
);
