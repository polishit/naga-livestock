import { Router } from 'express';
import {
  farmCreateSchema,
  farmLocationSchema,
  farmReassignSchema,
  farmUpdateSchema,
  fmtChip,
} from '@livestock/shared';
import { keysOf } from '../services/geoPhotos';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { dateOnly, today, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse, qstr, sent } from '../lib/http';
import { loadFarms, summarizeFarm } from '../services/metrics';
import { serializeCase, serializeVaccination, serializeVisit } from './serializers';

export const farmsRouter = Router();

/** Latitude and longitude come as a pair (for the farm and for the pasture). */
function checkPairs(d: {
  lat?: number | null;
  lng?: number | null;
  pastureLat?: number | null;
  pastureLng?: number | null;
}) {
  const fieldErrors: Record<string, string[]> = {};
  if ((d.lat == null) !== (d.lng == null)) fieldErrors.lng = ['Provide both latitude and longitude'];
  if ((d.pastureLat == null) !== (d.pastureLng == null))
    fieldErrors.pastureLng = ['Provide both pasture latitude and longitude'];
  if (Object.keys(fieldErrors).length) throw badRequest('Validation failed', { fieldErrors });
}

/**
 * Open cases copy the farm's pin, barangay and zone when reported. When the farm record is corrected
 * (moved pin, fixed barangay), the open cases that still carry the old farm values follow it, so the
 * case maps and barangay figures stay right. Closed cases keep their history; a case pinned to its own
 * spot on the map is left alone.
 */
async function syncOpenCases(
  before: { id: number; lat: number | null; lng: number | null; barangay: string; zone: string | null },
  after: { lat: number | null; lng: number | null; barangay: string; zone: string | null },
) {
  let moved = 0;
  if (before.lat !== after.lat || before.lng !== after.lng) {
    moved = (
      await prisma.diseaseCase.updateMany({
        where: {
          farmId: before.id,
          closedAt: null,
          locationSource: 'Farm Coordinates',
          lat: before.lat,
          lng: before.lng,
        },
        data:
          after.lat != null && after.lng != null
            ? { lat: after.lat, lng: after.lng }
            : { lat: null, lng: null, locationSource: null },
      })
    ).count;
  }
  if (before.barangay !== after.barangay)
    await prisma.diseaseCase.updateMany({
      where: { farmId: before.id, closedAt: null, barangay: before.barangay },
      data: { barangay: after.barangay },
    });
  if (before.zone !== after.zone)
    await prisma.diseaseCase.updateMany({
      where: { farmId: before.id, closedAt: null, zone: before.zone },
      data: { zone: after.zone },
    });
  return moved;
}

/** Open cases on this farm that still have no map location. */
const unmappedCaseCount = (farmId: number) =>
  prisma.diseaseCase.count({ where: { farmId, closedAt: null, OR: [{ lat: null }, { lng: null }] } });

farmsRouter.get(
  '/',
  ah(async (req, res) => {
    const barangay = qstr(req.query.barangay);
    const type = qstr(req.query.type);
    const raised = qstr(req.query.raised);
    const location = qstr(req.query.location);
    // ?archived=1 lists the archived farms (to restore one).
    let rows = (await loadFarms({ barangay, archived: req.query.archived === '1' })).map(summarizeFarm);
    if (type) rows = rows.filter((r) => r.type === type);
    if (raised) rows = rows.filter((r) => r.livestockRaised === raised);
    if (location === 'mapped') rows = rows.filter((r) => r.mapped);
    if (location === 'unmapped') rows = rows.filter((r) => !r.mapped);
    res.json(rows);
  }),
);

farmsRouter.get(
  '/:id',
  ah(async (req, res) => {
    const id = idParam(req);
    const farm = await prisma.farm.findUnique({ where: { id }, include: { owner: true } });
    if (!farm) throw notFound('Farm');
    const loaded = (
      await prisma.farm.findMany({
        where: { id },
        include: {
          owner: true,
          groups: {
            where: { archived: false },
            include: {
              updates: { orderBy: [{ month: 'asc' }, { id: 'asc' }] },
              animals: { where: { status: 'ACTIVE' }, select: { id: true } },
            },
            orderBy: { id: 'asc' },
          },
          visits: { where: { voidedAt: null }, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 1 },
        },
      })
    )[0];
    const visits = await prisma.farmVisit.findMany({
      where: { farmId: id, voidedAt: null },
      include: { case: { select: { code: true, disease: true } } },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    });
    const summary = summarizeFarm(loaded);
    const animals = await prisma.animal.findMany({
      where: { group: { farmId: id } },
      include: { group: true, chip: true },
      orderBy: { id: 'asc' },
    });
    const cases = await prisma.diseaseCase.findMany({
      where: { farmId: id, voidedAt: null },
      include: { farm: true, owner: true },
      orderBy: { reportedAt: 'desc' },
    });
    const vaccinations = await prisma.vaccination.findMany({
      where: { farmId: id },
      include: { farm: true, group: true, animal: true },
      orderBy: { date: 'desc' },
    });
    const archivedGroups = await prisma.populationGroup.findMany({
      where: { farmId: id, archived: true },
      orderBy: { id: 'asc' },
    });
    const updates = await prisma.populationUpdate.findMany({
      where: { group: { farmId: id } },
      include: { group: true },
      orderBy: [{ month: 'desc' }, { id: 'desc' }],
    });
    res.json({
      farm: {
        ...summary,
        pastureArea: farm.pastureArea,
        pastureLocation: farm.pastureLocation,
        pastureLat: farm.pastureLat,
        pastureLng: farm.pastureLng,
        remarks: farm.remarks,
        photoKeys: keysOf(farm.photoKeys),
        archived: farm.archived,
        createdAt: farm.createdAt,
        owner: {
          id: farm.owner.id,
          code: farm.owner.code,
          fullName: farm.owner.fullName,
          contact: farm.owner.contact,
          barangay: farm.owner.barangay,
        },
      },
      visits: visits.map(serializeVisit),
      groups: loaded.groups.map((g) => ({
        id: g.id,
        code: g.code,
        species: g.species,
        breed: g.breed,
        sex: g.sex,
        count: g.count,
        tagged: g.animals.length,
        healthStatus: g.healthStatus,
        purpose: g.purpose,
        remarks: g.remarks,
        lastVerified: g.lastVerified,
      })),
      animals: animals.map((a) => ({
        id: a.id,
        code: a.code,
        earTag: a.earTag,
        chipDisplay: a.chip ? fmtChip(a.chip.number) : null,
        species: a.species,
        sex: a.sex,
        status: a.status,
        groupCode: a.group.code,
      })),
      archivedGroups: archivedGroups.map((g) => ({
        id: g.id,
        code: g.code,
        species: g.species,
        breed: g.breed,
      })),
      cases: cases.map(serializeCase),
      vaccinations: vaccinations.map(serializeVaccination),
      updates: updates.map((u) => ({
        id: u.id,
        month: u.month,
        groupCode: u.group.code,
        species: u.group.species,
        count: u.count,
        previous: u.previous,
        change: u.change,
        reason: u.reason,
        kind: u.kind,
        superseded: u.superseded,
        createdBy: u.createdBy,
        createdAt: u.createdAt,
      })),
    });
  }),
);

farmsRouter.post(
  '/',
  ah(async (req, res) => {
    const d = parse(farmCreateSchema, req.body);
    const owner = await prisma.owner.findUnique({ where: { id: d.ownerId } });
    if (!owner || owner.status === 'ARCHIVED')
      throw badRequest('Validation failed', { fieldErrors: { ownerId: ['Select an active owner'] } });
    checkPairs(d);
    const farm = await prisma.$transaction(async (tx) => {
      const created = await tx.farm.create({
        data: {
          code: tempCode(),
          ownerId: d.ownerId,
          name: d.name,
          type: d.type,
          source: d.source ?? null,
          barangay: d.barangay,
          zone: d.zone ?? null,
          address: d.address ?? null,
          pastureArea: d.pastureArea ?? null,
          pastureLocation: d.pastureLocation ?? null,
          pastureLat: d.pastureLat ?? null,
          pastureLng: d.pastureLng ?? null,
          lat: d.lat ?? null,
          lng: d.lng ?? null,
          remarks: d.remarks ?? null,
          photoKeys: d.photoKeys?.length ? d.photoKeys : undefined,
        },
      });
      const f = await tx.farm.update({
        where: { id: created.id },
        data: { code: displayCode('FRM', created.id) },
      });
      await logActivity(
        'farm',
        f.id,
        'created',
        `Farm ${f.code} added to the masterlist (${f.name})`,
        req.user?.name,
        tx,
      );
      return f;
    });
    res.status(201).json(farm);
  }),
);

farmsRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(farmUpdateSchema, req.body);
    const before = await prisma.farm.findUnique({ where: { id } });
    if (!before) throw notFound('Farm');
    // Only the fields sent change (a blank field clears it); the rest keep their current values.
    const changes = {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.type !== undefined ? { type: d.type } : {}),
      ...(d.barangay !== undefined ? { barangay: d.barangay } : {}),
      ...sent(req.body, d, [
        'source',
        'zone',
        'address',
        'pastureArea',
        'pastureLocation',
        'pastureLat',
        'pastureLng',
        'lat',
        'lng',
        'remarks',
      ] as const),
      ...(d.photoKeys !== undefined ? { photoKeys: d.photoKeys } : {}),
    };
    checkPairs({ ...before, ...changes });
    const f = await prisma.farm.update({ where: { id }, data: changes });
    const moved = await syncOpenCases(before, f);
    await logActivity(
      'farm',
      id,
      'updated',
      `Farm ${f.code} updated${moved ? ` (${moved} open case pin(s) moved with the farm)` : ''}`,
      req.user?.name,
    );
    res.json({ ...f, unmappedCases: f.lat != null ? await unmappedCaseCount(id) : 0 });
  }),
);

farmsRouter.patch(
  '/:id/location',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(farmLocationSchema, req.body);
    const before = await prisma.farm.findUnique({ where: { id } });
    if (!before) throw notFound('Farm');
    const f = await prisma.farm.update({ where: { id }, data: { lat: d.lat, lng: d.lng } });
    await syncOpenCases(before, f);
    await logActivity(
      'farm',
      id,
      'geotagged',
      d.lat == null
        ? `Farm ${f.code} location cleared`
        : `Farm ${f.code} geotagged at ${d.lat.toFixed(6)}, ${d.lng!.toFixed(6)}`,
      req.user?.name,
    );
    res.json({ ...f, unmappedCases: f.lat != null ? await unmappedCaseCount(id) : 0 });
  }),
);

farmsRouter.post(
  '/:id/reassign',
  ah(async (req, res) => {
    const id = idParam(req);
    const { ownerId } = parse(farmReassignSchema, req.body);
    const farm = await prisma.farm.findUnique({ where: { id } });
    if (!farm) throw notFound('Farm');
    if (farm.ownerId === ownerId) throw badRequest('Farm already belongs to that owner');
    const owner = await prisma.owner.findUnique({ where: { id: ownerId } });
    if (!owner || owner.status === 'ARCHIVED') throw badRequest('Select an active owner');
    const animals = await prisma.animal.findMany({
      where: { status: 'ACTIVE', group: { farmId: id } },
      select: { id: true, code: true },
    });
    const f = await prisma.$transaction(async (tx) => {
      const updated = await tx.farm.update({ where: { id }, data: { ownerId } });
      // Open cases on the farm now list the new owner (the person to inform and coordinate with).
      await tx.diseaseCase.updateMany({ where: { farmId: id, closedAt: null }, data: { ownerId } });
      // The tagged animals change owner with the farm: give each one an ownership record.
      for (const a of animals) {
        const created = await tx.ownershipTransfer.create({
          data: {
            code: tempCode(),
            animalId: a.id,
            fromOwnerId: farm.ownerId,
            fromFarmId: id,
            toOwnerId: ownerId,
            toFarmId: id,
            date: dateOnly(today())!,
            type: 'TRANSFER',
            remarks: `Farm ${farm.code} reassigned to ${owner.fullName}`,
            createdBy: req.user?.name,
          },
        });
        const tr = await tx.ownershipTransfer.update({
          where: { id: created.id },
          data: { code: displayCode('TRF', created.id) },
        });
        await logActivity(
          'animal',
          a.id,
          'transfer',
          `${tr.code}: owner changed to ${owner.fullName} (farm ${farm.code} reassigned)`,
          req.user?.name,
          tx,
        );
      }
      await logActivity(
        'farm',
        id,
        'reassigned',
        `Farm ${updated.code} reassigned to ${owner.fullName}${animals.length ? ` (${animals.length} tagged animal(s) transferred)` : ''}`,
        req.user?.name,
        tx,
      );
      return updated;
    });
    res.json({ ...f, transferredAnimals: animals.length });
  }),
);

farmsRouter.post(
  '/:id/archive',
  ah(async (req, res) => {
    const id = idParam(req);
    const groups = await prisma.populationGroup.findMany({
      where: { farmId: id, archived: false },
      include: { animals: { where: { status: 'ACTIVE' } } },
    });
    const blockers: string[] = [];
    if (groups.some((g) => g.count > 0)) blockers.push('Farm has population groups with animals');
    if (groups.some((g) => g.animals.length > 0)) blockers.push('Farm has active tagged animals');
    const openCases = await prisma.diseaseCase.count({ where: { farmId: id, closedAt: null } });
    if (openCases) blockers.push(`Farm has ${openCases} open disease case(s) — close them first`);
    if (blockers.length) throw badRequest(`Cannot archive farm: ${blockers.join('; ')}.`);
    const f = await prisma.$transaction(async (tx) => {
      await tx.populationGroup.updateMany({ where: { farmId: id }, data: { archived: true } });
      return tx.farm.update({ where: { id }, data: { archived: true } });
    });
    await logActivity('farm', id, 'archived', `Farm ${f.code} archived`, req.user?.name);
    res.json({ ...f, createdAt: ymd(f.createdAt) });
  }),
);

/** Give the farm's open, unmapped cases the farm's coordinates. */
farmsRouter.post(
  '/:id/locate-cases',
  ah(async (req, res) => {
    const id = idParam(req);
    const farm = await prisma.farm.findUnique({ where: { id } });
    if (!farm) throw notFound('Farm');
    if (farm.lat == null || farm.lng == null) throw badRequest('This farm has no location yet');
    const r = await prisma.diseaseCase.updateMany({
      where: { farmId: id, closedAt: null, OR: [{ lat: null }, { lng: null }] },
      data: { lat: farm.lat, lng: farm.lng, locationSource: 'Farm Coordinates' },
    });
    if (r.count)
      await logActivity(
        'farm',
        id,
        'geotagged',
        `Farm ${farm.code} location applied to ${r.count} case(s)`,
        req.user?.name,
      );
    res.json({ updated: r.count });
  }),
);
