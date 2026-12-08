import { Router } from 'express';
import {
  SCAN_PURPOSE_LABELS,
  auditFinishSchema,
  auditScanSchema,
  auditStartSchema,
  isoDate,
  scanCode,
  type ScanPurpose,
} from '@livestock/shared';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { ah, badRequest, idParam, notFound, parse, qstr } from '../lib/http';
import { logScan, scanAlerts, unaccounted } from '../services/monitoring';
import { scanLookupAll } from './chips';
import { createMissing } from './missing';

/**
 * Livestock Checks (Reports, Assistance & Monitoring): animals not seen for a long time, field
 * audits by scanning every tag on a farm, and the scan log.
 */
export const monitoringRouter = Router();

monitoringRouter.get(
  '/unaccounted',
  ah(async (_req, res) => {
    res.json(await unaccounted());
  }),
);

/** The scan log: newest first, optionally for one animal or one purpose. */
monitoringRouter.get(
  '/scans',
  ah(async (req, res) => {
    const animalId = Number(req.query.animalId) || undefined;
    const purpose = qstr(req.query.purpose);
    const rows = await prisma.scanEvent.findMany({
      where: { ...(animalId ? { animalId } : {}), ...(purpose ? { purpose } : {}) },
      orderBy: { at: 'desc' },
      take: animalId ? 50 : 500,
    });
    const animals = await prisma.animal.findMany({
      where: { id: { in: rows.map((r) => r.animalId).filter((x): x is number => !!x) } },
      select: { id: true, code: true, species: true },
    });
    const aBy = new Map(animals.map((a) => [a.id, a]));
    res.json(
      rows.map((r) => ({
        id: r.id,
        at: r.at,
        code: r.code,
        found: r.found,
        purpose: r.purpose,
        purposeLabel: SCAN_PURPOSE_LABELS[r.purpose as ScanPurpose] ?? r.purpose,
        place: r.place,
        lat: r.lat,
        lng: r.lng,
        alert: r.alert,
        by: r.byName,
        animalId: r.animalId,
        animalCode: r.animalId ? (aBy.get(r.animalId)?.code ?? null) : null,
        species: r.animalId ? (aBy.get(r.animalId)?.species ?? null) : null,
      })),
    );
  }),
);

/* ---------------- field audits ---------------- */

type Audit = Awaited<ReturnType<typeof prisma.fieldAudit.findFirstOrThrow>>;
const ids = (j: unknown) => (Array.isArray(j) ? (j as number[]) : []);

async function serializeAudit(a: Audit, full = false) {
  const farm = await prisma.farm.findUnique({
    where: { id: a.farmId },
    select: {
      id: true,
      code: true,
      name: true,
      barangay: true,
      owner: { select: { id: true, fullName: true } },
    },
  });
  const expected = ids(a.expected);
  const found = ids(a.found);
  const others = ids(a.others);
  const base = {
    id: a.id,
    code: a.code,
    status: a.status,
    farmId: a.farmId,
    farmName: farm?.name,
    farmCode: farm?.code,
    barangay: farm?.barangay,
    ownerName: farm?.owner.fullName,
    expectedCount: expected.length,
    foundCount: found.filter((x) => expected.includes(x)).length,
    othersCount: others.length,
    notFoundCount:
      a.status === 'DONE' ? ids(a.notFound).length : expected.filter((x) => !found.includes(x)).length,
    note: a.note,
    startedBy: a.startedBy,
    createdAt: a.createdAt,
    finishedAt: a.finishedAt,
  };
  if (!full) return base;
  const animals = await prisma.animal.findMany({
    where: { id: { in: [...expected, ...others] } },
    include: { group: { include: { farm: { select: { name: true } } } } },
  });
  const row = (x: (typeof animals)[number]) => ({
    id: x.id,
    code: x.code,
    earTag: x.earTag,
    species: x.species,
    sex: x.sex,
    status: x.status,
    farmName: x.group.farm.name,
    lastSeenAt: x.lastSeenAt,
  });
  return {
    ...base,
    animals: animals
      .filter((x) => expected.includes(x.id))
      .map((x) => ({ ...row(x), found: found.includes(x.id) }))
      .sort((p, q) => Number(p.found) - Number(q.found) || p.code.localeCompare(q.code)),
    others: animals.filter((x) => others.includes(x.id)).map(row),
  };
}

monitoringRouter.get(
  '/audits',
  ah(async (_req, res) => {
    const rows = await prisma.fieldAudit.findMany({ orderBy: { id: 'desc' }, take: 200 });
    res.json(await Promise.all(rows.map((a) => serializeAudit(a))));
  }),
);

monitoringRouter.get(
  '/audits/:id',
  ah(async (req, res) => {
    const a = await prisma.fieldAudit.findUnique({ where: { id: idParam(req) } });
    if (!a) throw notFound('Field audit');
    res.json(await serializeAudit(a, true));
  }),
);

/** Start a field audit: every tagged, active animal on the farm is expected to be scanned. */
monitoringRouter.post(
  '/audits',
  ah(async (req, res) => {
    const d = parse(auditStartSchema, req.body);
    const farm = await prisma.farm.findUnique({ where: { id: d.farmId } });
    if (!farm || farm.archived)
      throw badRequest('Validation failed', { fieldErrors: { farmId: ['Select an active farm'] } });
    const open = await prisma.fieldAudit.findFirst({ where: { farmId: farm.id, status: 'OPEN' } });
    if (open) return res.status(200).json({ id: open.id, resumed: true });
    const animals = await prisma.animal.findMany({
      where: { status: { in: ['ACTIVE', 'MISSING'] }, group: { farmId: farm.id } },
      select: { id: true },
    });
    if (!animals.length)
      throw badRequest('Validation failed', {
        fieldErrors: { farmId: [`${farm.name} has no tagged animals to check`] },
      });
    const a = await prisma.$transaction(async (tx) => {
      const c = await tx.fieldAudit.create({
        data: {
          code: tempCode(),
          farmId: farm.id,
          expected: animals.map((x) => x.id),
          found: [],
          others: [],
          startedBy: req.user?.name ?? null,
        },
      });
      const a = await tx.fieldAudit.update({ where: { id: c.id }, data: { code: displayCode('AUD', c.id) } });
      await logActivity(
        'fieldAudit',
        a.id,
        'started',
        `Field audit of ${farm.name} (${animals.length} tagged)`,
        req.user?.name,
        tx,
      );
      return a;
    });
    res.status(201).json({ id: a.id, resumed: false });
  }),
);

/** Scan one tag during the audit: found on this farm, registered elsewhere, or unknown. */
monitoringRouter.post(
  '/audits/:id/scan',
  ah(async (req, res) => {
    const d = parse(auditScanSchema, req.body);
    const a = await prisma.fieldAudit.findUnique({ where: { id: idParam(req) } });
    if (!a) throw notFound('Field audit');
    if (a.status !== 'OPEN') throw badRequest('This field audit is already finished.');
    const r: any = await scanLookupAll(d.q);
    const expected = ids(a.expected);
    const found = ids(a.found);
    const others = ids(a.others);
    const alerts = r.animal ? await scanAlerts(r.animal.id) : [];
    let result: 'FOUND' | 'ALREADY' | 'OTHER_FARM' | 'NOT_AN_ANIMAL';
    if (!r.animal) result = 'NOT_AN_ANIMAL';
    else if (expected.includes(r.animal.id)) result = found.includes(r.animal.id) ? 'ALREADY' : 'FOUND';
    else result = 'OTHER_FARM';
    if (r.animal) {
      await logScan(
        { found: r.found, code: scanCode(d.q), animalId: r.animal.id, ownerId: r.animal.ownerId, alerts },
        { purpose: 'AUDIT', place: d.place, lat: d.lat, lng: d.lng },
        req.user,
        a.id,
      );
      await prisma.fieldAudit.update({
        where: { id: a.id },
        data:
          result === 'FOUND'
            ? { found: [...found, r.animal.id] }
            : result === 'OTHER_FARM' && !others.includes(r.animal.id)
              ? { others: [...others, r.animal.id] }
              : {},
      });
    }
    const fresh = await prisma.fieldAudit.findUniqueOrThrow({ where: { id: a.id } });
    res.json({
      result,
      animal: r.animal ?? null,
      alerts,
      message:
        result === 'FOUND'
          ? `${r.animal.code} found.`
          : result === 'ALREADY'
            ? `${r.animal.code} was already scanned.`
            : result === 'OTHER_FARM'
              ? `${r.animal.code} is registered to ${r.animal.farmName} (${r.animal.ownerName}), not this farm.`
              : (r.problem ?? 'This is not a tagged animal.'),
      audit: await serializeAudit(fresh, true),
    });
  }),
);

/** Finish: animals not scanned are listed; the ones picked are reported missing now. */
monitoringRouter.post(
  '/audits/:id/finish',
  ah(async (req, res) => {
    const d = parse(auditFinishSchema, req.body ?? {});
    const a = await prisma.fieldAudit.findUnique({ where: { id: idParam(req) } });
    if (!a) throw notFound('Field audit');
    if (a.status !== 'OPEN') throw badRequest('This field audit is already finished.');
    const expected = ids(a.expected);
    const found = ids(a.found);
    const missingIds = expected.filter((x) => !found.includes(x));
    const bad = d.reportMissing.filter((x) => !missingIds.includes(x));
    if (bad.length) throw badRequest('Only animals that were not found can be reported missing.');
    const farm = await prisma.farm.findUniqueOrThrow({ where: { id: a.farmId } });
    const reported: string[] = [];
    for (const animalId of d.reportMissing) {
      const animal = await prisma.animal.findUnique({ where: { id: animalId } });
      if (!animal || animal.status !== 'ACTIVE') continue;
      const m = await createMissing(
        {
          ownerId: farm.ownerId,
          farmId: farm.id,
          animalId,
          species: animal.species,
          heads: 1,
          description: `Not found in field audit ${a.code}`,
          lastSeenAt: animal.lastSeenAt ? animal.lastSeenAt.toISOString().slice(0, 10) : isoDate(),
          lastSeenPlace: `${farm.name}, ${farm.barangay}`,
        },
        'OFFICE',
        req.user?.name,
      );
      reported.push(m.code);
    }
    const done = await prisma.fieldAudit.update({
      where: { id: a.id },
      data: { status: 'DONE', notFound: missingIds, note: d.note ?? null, finishedAt: new Date() },
    });
    await logActivity(
      'fieldAudit',
      a.id,
      'finished',
      `${found.length} of ${expected.length} found${reported.length ? `; reported missing: ${reported.join(', ')}` : ''}`,
      req.user?.name,
    );
    res.json({ ok: true, reported, audit: await serializeAudit(done, true) });
  }),
);
