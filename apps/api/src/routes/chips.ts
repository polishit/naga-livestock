import { Router } from 'express';
import {
  CHIP_KIND_LABELS,
  CHIP_REMOVE_REASON_LABELS,
  CHIP_STATUS_LABELS,
  chipAttachSchema,
  chipProblem,
  chipReceiveSchema,
  chipRemoveSchema,
  chipUpdateSchema,
  fmtChip,
  normalizeChip,
  scanCode,
  scanContextSchema,
  type ChipKind,
  type ChipRemoveReason,
  type ChipStatus,
} from '@livestock/shared';
import { logScan, scanAlerts } from '../services/monitoring';
import { stockSummary } from '../services/supplies';
import { prisma, type Prisma } from '../db';
import { logActivity } from '../lib/activity';
import { assertNotFuture, dateOnly, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse, qstr } from '../lib/http';
import { getSettings } from '../services/settings';
import { adjustGroupCount } from './population';
import { notifyAnimalGone } from '../services/ownerSide';

export const chipsRouter = Router();

type Tx = Prisma.TransactionClient;
const animalWith = { group: { include: { farm: { include: { owner: true } } } } } as const;

/** The animal a chip points to, in the short form every chip screen uses. */
function animalBrief(a: any) {
  if (!a) return null;
  return {
    id: a.id,
    code: a.code,
    earTag: a.earTag,
    species: a.species,
    sex: a.sex,
    status: a.status,
    farmId: a.group?.farm?.id,
    farmName: a.group?.farm?.name,
    ownerId: a.group?.farm?.owner?.id,
    ownerName: a.group?.farm?.owner?.fullName,
    ownerContact: a.group?.farm?.owner?.contact ?? null,
    barangay: a.group?.farm?.barangay,
  };
}

export function serializeChip(c: any) {
  const uses = c.assignments?.length ?? c._count?.assignments ?? 0;
  return {
    id: c.id,
    number: c.number,
    display: fmtChip(c.number),
    kind: c.kind,
    kindLabel: CHIP_KIND_LABELS[c.kind as ChipKind] ?? c.kind,
    status: c.status,
    statusLabel:
      c.status === 'AVAILABLE' && uses > 0
        ? 'Returned (ready to reuse)'
        : (CHIP_STATUS_LABELS[c.status as ChipStatus] ?? c.status),
    uses,
    batch: c.batch,
    receivedAt: ymd(c.receivedAt),
    remarks: c.remarks,
    animal: animalBrief(c.animal),
    updatedAt: c.updatedAt,
  };
}

function serializeAssignment(h: any) {
  return {
    id: h.id,
    chipNumber: h.chip?.number,
    chipDisplay: fmtChip(h.chip?.number),
    animalId: h.animalId,
    animalCode: h.animal?.code,
    species: h.animal?.species,
    attachedAt: ymd(h.attachedAt),
    attachedBy: h.attachedBy,
    removedAt: ymd(h.removedAt),
    removedBy: h.removedBy,
    removeReason: h.removeReason,
    removeReasonLabel: h.removeReason
      ? (CHIP_REMOVE_REASON_LABELS[h.removeReason as ChipRemoveReason] ?? h.removeReason)
      : null,
    remarks: h.remarks,
  };
}

/** Checks the number against the office's rule (Philippine-only or any ISO number). */
async function checkNumber(raw: string, field = 'number') {
  const s = await getSettings();
  const problem = chipProblem(raw, s.chipPhOnly);
  if (problem) throw badRequest('Validation failed', { fieldErrors: { [field]: [problem] } });
  return normalizeChip(raw)!;
}

/**
 * Puts a chip on an animal. A number never seen before is registered on the spot (chips bought
 * outside the office stock still work). A chip on another animal, or marked damaged or lost, is refused.
 */
export async function attachChip(
  tx: Tx,
  animalId: number,
  input: { number: string; kind: ChipKind; date: string; remarks?: string | null },
  by?: string,
) {
  const animal = await tx.animal.findUnique({ where: { id: animalId }, include: { chip: true } });
  if (!animal) throw notFound('Animal');
  if (animal.status !== 'ACTIVE')
    throw badRequest(
      `${animal.code} is not active (${animal.status.toLowerCase()}). Only active animals get a chip.`,
    );
  if (animal.chip)
    throw badRequest(
      `${animal.code} already has chip ${fmtChip(animal.chip.number)}. Remove it first, then put on the new one.`,
    );
  const existing = await tx.rfidChip.findUnique({
    where: { number: input.number },
    include: { animal: true },
  });
  if (existing?.status === 'IN_USE')
    throw badRequest('Validation failed', {
      fieldErrors: {
        number: [
          `This chip is on ${existing.animal?.code ?? 'another animal'}. Remove it from that animal first.`,
        ],
      },
    });
  if (existing && existing.status !== 'AVAILABLE')
    throw badRequest('Validation failed', {
      fieldErrors: {
        number: [
          `This chip is marked ${CHIP_STATUS_LABELS[existing.status as ChipStatus].toLowerCase()} in Chip Stock. Use another chip, or set it back to Available there.`,
        ],
      },
    });
  const chip = existing
    ? await tx.rfidChip.update({
        where: { id: existing.id },
        data: { status: 'IN_USE', animalId, kind: input.kind ?? existing.kind },
      })
    : await tx.rfidChip.create({
        data: {
          number: input.number,
          kind: input.kind,
          status: 'IN_USE',
          animalId,
          receivedAt: dateOnly(input.date),
          remarks: 'Registered when put on the animal (not from the office stock list)',
          createdBy: by,
        },
      });
  await tx.chipAssignment.create({
    data: {
      chipId: chip.id,
      animalId,
      attachedAt: dateOnly(input.date)!,
      attachedBy: by,
      remarks: input.remarks ?? null,
    },
  });
  await logActivity(
    'animal',
    animalId,
    'chip attached',
    `RFID chip ${fmtChip(chip.number)} put on${existing && existing.status === 'AVAILABLE' ? ' (reused chip)' : ''}`,
    by,
    tx,
  );
  return chip;
}

/** Takes the chip off an animal; it goes back to stock for reuse, or is marked damaged or lost. */
export async function removeChip(
  tx: Tx,
  animalId: number,
  input: {
    reason: ChipRemoveReason;
    after: 'REUSE' | 'DAMAGED' | 'LOST';
    date: string;
    remarks?: string | null;
  },
  by?: string,
) {
  const chip = await tx.rfidChip.findUnique({ where: { animalId } });
  if (!chip) throw badRequest('This animal has no chip.');
  const open = await tx.chipAssignment.findFirst({
    where: { chipId: chip.id, animalId, removedAt: null },
    orderBy: { id: 'desc' },
  });
  if (open && ymd(open.attachedAt)! > input.date)
    throw badRequest('Validation failed', {
      fieldErrors: { date: [`The chip was put on ${ymd(open.attachedAt)}. Choose that day or later.`] },
    });
  await tx.rfidChip.update({
    where: { id: chip.id },
    data: {
      animalId: null,
      status: input.after === 'REUSE' ? 'AVAILABLE' : input.after,
    },
  });
  if (open)
    await tx.chipAssignment.update({
      where: { id: open.id },
      data: {
        removedAt: dateOnly(input.date),
        removedBy: by,
        removeReason: input.reason,
        remarks: [open.remarks, input.remarks].filter(Boolean).join(' · ') || null,
      },
    });
  await logActivity(
    'animal',
    animalId,
    'chip removed',
    `RFID chip ${fmtChip(chip.number)} removed (${CHIP_REMOVE_REASON_LABELS[input.reason].toLowerCase()}); ${
      input.after === 'REUSE' ? 'returned to stock for reuse' : `marked ${input.after.toLowerCase()}`
    }`,
    by,
    tx,
  );
  return chip;
}

/** Chip Stock: every chip with where it is now. */
chipsRouter.get(
  '/',
  ah(async (req, res) => {
    const status = qstr(req.query.status);
    const q = qstr(req.query.q)?.replace(/\D/g, '');
    const chips = await prisma.rfidChip.findMany({
      where: {
        // "To collect": still on an animal that died or was slaughtered.
        ...(status === 'COLLECT'
          ? { status: 'IN_USE', animal: { status: { in: ['DECEASED', 'SLAUGHTERED'] as const } } }
          : status === 'BROKEN'
            ? { status: { in: ['DAMAGED', 'LOST'] } }
            : status
              ? { status }
              : {}),
        ...(q ? { number: { contains: q } } : {}),
      },
      include: { animal: { include: animalWith }, _count: { select: { assignments: true } } },
      orderBy: [{ status: 'asc' }, { number: 'asc' }],
      take: 2000,
    });
    res.json(chips.map(serializeChip));
  }),
);

/** Counts for the Chip Stock cards and the dashboard. */
chipsRouter.get(
  '/summary',
  ah(async (_req, res) => {
    const [byStatus, reused, animals, chipped] = await Promise.all([
      prisma.rfidChip.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.rfidChip.count({ where: { status: 'AVAILABLE', assignments: { some: {} } } }),
      prisma.animal.count({ where: { status: 'ACTIVE' } }),
      prisma.animal.count({ where: { status: 'ACTIVE', chip: { isNot: null } } }),
    ]);
    const n = (s: string) => byStatus.find((x) => x.status === s)?._count._all ?? 0;
    // Gone animals still wearing a chip: collect it so it can be reused.
    const toCollect = await prisma.rfidChip.count({
      where: { status: 'IN_USE', animal: { status: { in: ['DECEASED', 'SLAUGHTERED'] } } },
    });
    res.json({
      available: n('AVAILABLE'),
      returned: reused,
      inUse: n('IN_USE'),
      damaged: n('DAMAGED'),
      lost: n('LOST'),
      total: byStatus.reduce((a, x) => a + x._count._all, 0),
      animals,
      chipped,
      percentChipped: animals ? Math.round((chipped / animals) * 100) : 0,
      toCollect,
    });
  }),
);

/**
 * One box for every scan: a chip number, an ear tag or an Animal ID. Tells the screen what was found
 * (an animal, a chip in stock, or nothing) so it can open the animal or offer to register the chip.
 */
chipsRouter.get(
  '/scan',
  ah(async (req, res) => {
    const r: any = await scanLookupAll(qstr(req.query.q) ?? '');
    // Warnings for the animal (missing, quarantine area, dead or sold), and the scan log.
    const ctx = parse(scanContextSchema, req.query);
    r.alerts = r.animal ? await scanAlerts(r.animal.id) : [];
    await logScan(
      {
        found: r.found,
        code: scanCode(qstr(req.query.q) ?? ''),
        animalId: r.animal?.id,
        ownerId: r.owner?.id ?? r.animal?.ownerId,
        alerts: r.alerts,
      },
      ctx,
      req.user,
    );
    res.json(r);
  }),
);

/**
 * What a scan or typed code points to: an RFID chip number, a QR link or code, an ear tag, an
 * Animal ID, an owner number, or a blank QR tag. Used by the CVO system (and the owner app, which
 * only shows what belongs to the owner).
 */
export async function scanLookupAll(input: string) {
  const raw = scanCode(input);
  if (!raw) throw badRequest('Scan or type a chip number, QR code, ear tag or Animal ID');
  const number = normalizeChip(raw);
  // Chip numbers are 15 digits (a QR code or ear tag with letters is not a chip).
  if (number && !/[a-z]/i.test(raw)) {
    const chip = await prisma.rfidChip.findUnique({
      where: { number },
      include: { animal: { include: animalWith }, _count: { select: { assignments: true } } },
    });
    if (chip?.animal)
      return { found: 'animal', number, chip: serializeChip(chip), animal: animalBrief(chip.animal) };
    if (chip) return { found: 'chip', number, chip: serializeChip(chip), animal: null };
    const s = await getSettings();
    return { found: 'none', number, problem: chipProblem(number, s.chipPhOnly), animal: null };
  }
  const up = raw.toUpperCase();
  const a = await prisma.animal.findFirst({
    where: { OR: [{ code: up }, { earTag: raw }, { earTag: up }] },
    include: { ...animalWith, chip: true },
  });
  if (a)
    return {
      found: 'animal',
      number: a.chip?.number ?? null,
      chip: a.chip ? serializeChip(a.chip) : null,
      animal: animalBrief(a),
    };
  const owner = await prisma.owner.findUnique({
    where: { code: up },
    include: { farms: { where: { archived: false }, orderBy: { id: 'asc' } } },
  });
  if (owner)
    return {
      found: 'owner',
      number: null,
      animal: null,
      owner: {
        id: owner.id,
        code: owner.code,
        fullName: owner.fullName,
        barangay: owner.barangay,
        contact: owner.contact,
        status: owner.status,
        farms: owner.farms.map((f) => ({ id: f.id, code: f.code, name: f.name, barangay: f.barangay })),
      },
    };
  // A supply label (SUP-0001): open it in the Inventory to receive or issue stock.
  if (/^SUP-\d+$/.test(up)) {
    const item = await prisma.supplyItem.findUnique({ where: { code: up } });
    if (item) {
      const st = (await stockSummary(true)).find((x) => x.id === item.id);
      return {
        found: 'supply',
        number: null,
        animal: null,
        supply: {
          id: item.id,
          code: item.code,
          name: item.name,
          unit: item.unit,
          onHand: st?.onHand ?? 0,
          status: st?.status ?? null,
          archived: item.archived,
        },
      };
    }
  }
  return {
    found: 'none',
    number: null,
    problem: /^\d+$/.test(raw.replace(/\D/g, ''))
      ? 'A chip number has 15 digits. Check the number and scan again.'
      : `Nothing is registered under "${raw}" (not an ear tag, RFID chip, Animal ID or owner number).`,
    animal: null,
  };
}

/** One chip with every animal it was on. */
chipsRouter.get(
  '/:id',
  ah(async (req, res) => {
    const chip = await prisma.rfidChip.findUnique({
      where: { id: idParam(req) },
      include: {
        animal: { include: animalWith },
        assignments: { include: { animal: true }, orderBy: [{ attachedAt: 'desc' }, { id: 'desc' }] },
      },
    });
    if (!chip) throw notFound('Chip');
    res.json({
      ...serializeChip(chip),
      history: chip.assignments.map((h) => serializeAssignment({ ...h, chip })),
    });
  }),
);

/** Chips received from the supplier: a list of numbers, or a first number and how many follow. */
chipsRouter.post(
  '/receive',
  ah(async (req, res) => {
    const d = parse(chipReceiveSchema, req.body);
    assertNotFuture({ receivedAt: d.receivedAt });
    const s = await getSettings();
    let numbers: string[] = [];
    if (d.numbers.length) numbers = d.numbers.map((x) => x.trim()).filter(Boolean);
    else {
      const first = normalizeChip(d.first);
      if (!first)
        throw badRequest('Validation failed', { fieldErrors: { first: ['A chip number has 15 digits.'] } });
      const start = BigInt(first);
      numbers = Array.from({ length: d.count! }, (_, i) => (start + BigInt(i)).toString().padStart(15, '0'));
    }
    const bad = numbers
      .map((raw, i) => ({ raw, line: i + 1, problem: chipProblem(raw, s.chipPhOnly) }))
      .filter((x) => x.problem);
    if (bad.length)
      throw badRequest(
        `Line ${bad[0].line} ("${bad[0].raw}"): ${bad[0].problem}${bad.length > 1 ? ` (${bad.length} lines have a problem)` : ''}`,
      );
    const clean = [...new Set(numbers.map((x) => normalizeChip(x)!))];
    const have = new Set(
      (await prisma.rfidChip.findMany({ where: { number: { in: clean } }, select: { number: true } })).map(
        (c) => c.number,
      ),
    );
    const fresh = clean.filter((n) => !have.has(n));
    if (fresh.length)
      await prisma.rfidChip.createMany({
        data: fresh.map((number) => ({
          number,
          kind: d.kind,
          status: 'AVAILABLE',
          batch: d.batch ?? null,
          receivedAt: dateOnly(d.receivedAt),
          remarks: d.remarks ?? null,
          createdBy: req.user?.name,
        })),
      });
    await logActivity(
      'chip',
      0,
      'received',
      `${fresh.length} RFID chip(s) added to stock${d.batch ? ` (batch ${d.batch})` : ''}`,
      req.user?.name,
    );
    res
      .status(201)
      .json({ added: fresh.length, skipped: clean.length - fresh.length, duplicates: [...have] });
  }),
);

/** Mark a chip that is not on an animal as damaged or lost, or back to available. */
chipsRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(chipUpdateSchema, req.body);
    const chip = await prisma.rfidChip.findUnique({ where: { id } });
    if (!chip) throw notFound('Chip');
    if (chip.status === 'IN_USE' && d.status)
      throw badRequest('This chip is on an animal. Remove it from the animal first (on the animal’s page).');
    const updated = await prisma.rfidChip.update({
      where: { id },
      data: {
        ...(d.status ? { status: d.status } : {}),
        ...(d.kind ? { kind: d.kind } : {}),
        ...('batch' in req.body ? { batch: d.batch ?? null } : {}),
        ...('remarks' in req.body ? { remarks: d.remarks ?? null } : {}),
      },
      include: { animal: { include: animalWith }, _count: { select: { assignments: true } } },
    });
    if (d.status && d.status !== chip.status)
      await logActivity(
        'chip',
        id,
        'updated',
        `Chip ${fmtChip(chip.number)} marked ${CHIP_STATUS_LABELS[d.status].toLowerCase()}`,
        req.user?.name,
      );
    res.json(serializeChip(updated));
  }),
);

/** Animal routes: put on and take off a chip (mounted under /api/animals). */
export const animalChipRouter = Router();

animalChipRouter.post(
  '/:id/chip',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(chipAttachSchema, req.body);
    assertNotFuture({ date: d.date });
    await checkNumber(d.number);
    const chip = await prisma.$transaction((tx) => attachChip(tx, id, d, req.user?.name));
    res.status(201).json({ id: chip.id, number: chip.number, display: fmtChip(chip.number) });
  }),
);

animalChipRouter.post(
  '/:id/chip/remove',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(chipRemoveSchema, req.body);
    assertNotFuture({ date: d.date });
    const chip = await prisma.$transaction(async (tx) => {
      const removed = await removeChip(tx, id, d, req.user?.name);
      // "Animal died" or "Animal slaughtered" also records it on the animal: it leaves the
      // registry and its herd count goes down by one, the same as editing its status.
      const leaving = d.reason === 'DIED' ? 'DECEASED' : d.reason === 'SLAUGHTERED' ? 'SLAUGHTERED' : null;
      if (leaving) {
        const a = await tx.animal.findUnique({ where: { id } });
        if (a && (a.status === 'ACTIVE' || a.status === 'MISSING')) {
          await tx.animal.update({ where: { id }, data: { status: leaving } });
          if (a.status === 'ACTIVE')
            await adjustGroupCount(
              tx,
              a.groupId,
              -1,
              `${a.code} marked ${leaving.toLowerCase()} (chip removed)`,
              req.user?.name,
            );
          await logActivity(
            'animal',
            id,
            'status changed',
            `${a.code} marked ${leaving.toLowerCase()} when its chip was removed`,
            req.user?.name,
            tx,
          );
          await notifyAnimalGone(id, leaving, 'its RFID chip was removed', tx);
        }
      }
      return removed;
    });
    res.json({ id: chip.id, number: chip.number });
  }),
);

/** The chip history of one animal (every chip it wore). */
export async function chipHistoryOf(animalId: number) {
  const rows = await prisma.chipAssignment.findMany({
    where: { animalId },
    include: { chip: true, animal: true },
    orderBy: [{ attachedAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map(serializeAssignment);
}
