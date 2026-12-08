import { Router } from 'express';
import {
  BARANGAYS,
  SUPPLY_MOVEMENT_LABELS,
  activityPlanSchema,
  supplyIssueSchema,
  supplyReturnSchema,
  supplyAdjustSchema,
  supplyItemSchema,
  supplyReceiveSchema,
} from '@livestock/shared';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { assertNotFuture, dateOnly, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse } from '../lib/http';
import { itemForService, manpower, stockSummary, supplyForecast } from '../services/supplies';
import { getSettings } from '../services/settings';

/** Logistics: supplies in stock, deliveries, stock changes, the forecast and manpower. */
export const suppliesRouter = Router();
const round = (n: number) => Math.round(n * 100) / 100;

suppliesRouter.get(
  '/',
  ah(async (req, res) => res.json(await stockSummary(req.query.archived === '1'))),
);

suppliesRouter.get(
  '/forecast',
  ah(async (_req, res) => res.json(await supplyForecast())),
);

suppliesRouter.get(
  '/manpower',
  ah(async (_req, res) => res.json(await manpower())),
);

suppliesRouter.get(
  '/:id',
  ah(async (req, res) => {
    const id = idParam(req);
    const item = await prisma.supplyItem.findUnique({
      where: { id },
      include: {
        lots: { orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }] },
        movements: { orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 100, include: { lot: true } },
      },
    });
    if (!item) throw notFound('Supply');
    const summary = (await stockSummary(true)).find((s) => s.id === id);
    res.json({
      ...summary,
      lots: item.lots.map((l) => ({
        id: l.id,
        lotNo: l.lotNo,
        received: l.received,
        remaining: l.remaining,
        expiry: ymd(l.expiry),
        receivedAt: ymd(l.receivedAt),
        source: l.source,
      })),
      movements: item.movements.map((m) => ({
        id: m.id,
        type: m.type,
        typeLabel: SUPPLY_MOVEMENT_LABELS[m.type] ?? m.type,
        quantity: m.quantity,
        date: ymd(m.date),
        lotNo: m.lot?.lotNo ?? null,
        vaccinationId: m.vaccinationId,
        issuedTo: m.issuedTo,
        note: m.note,
        by: m.createdBy,
      })),
    });
  }),
);

suppliesRouter.post(
  '/',
  ah(async (req, res) => {
    const d = parse(supplyItemSchema, req.body);
    const dup = await prisma.supplyItem.findFirst({ where: { name: d.name, archived: false } });
    if (dup)
      throw badRequest('Validation failed', { fieldErrors: { name: [`${dup.code} already has this name`] } });
    const item = await prisma.$transaction(async (tx) => {
      const c = await tx.supplyItem.create({
        data: {
          code: tempCode(),
          name: d.name,
          category: d.category,
          unit: d.unit,
          perHead: d.perHead,
          serviceType: d.serviceType ?? null,
          productName: d.productName ?? null,
          reorderLevel: d.reorderLevel,
          remarks: d.remarks ?? null,
          createdBy: req.user?.name,
        },
      });
      return tx.supplyItem.update({ where: { id: c.id }, data: { code: displayCode('SUP', c.id) } });
    });
    await logActivity(
      'supply',
      item.id,
      'added',
      `${item.code}: ${item.name} added to the inventory`,
      req.user?.name,
    );
    res.status(201).json(item);
  }),
);

suppliesRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const id = idParam(req);
    const before = await prisma.supplyItem.findUnique({ where: { id } });
    if (!before) throw notFound('Supply');
    // Archive or bring back (an item no longer stocked keeps its history).
    if ('archived' in req.body && Object.keys(req.body).length === 1) {
      const archived = !!req.body.archived;
      const item = await prisma.supplyItem.update({ where: { id }, data: { archived } });
      await logActivity(
        'supply',
        id,
        archived ? 'archived' : 'restored',
        `${item.code} ${archived ? 'archived' : 'restored'}`,
        req.user?.name,
      );
      return res.json(item);
    }
    const d = parse(supplyItemSchema, req.body);
    const item = await prisma.supplyItem.update({
      where: { id },
      data: {
        name: d.name,
        category: d.category,
        unit: d.unit,
        perHead: d.perHead,
        serviceType: d.serviceType ?? null,
        productName: d.productName ?? null,
        reorderLevel: d.reorderLevel,
        remarks: d.remarks ?? null,
      },
    });
    await logActivity('supply', id, 'updated', `${item.code}: details updated`, req.user?.name);
    res.json(item);
  }),
);

/** A delivery: its quantity, lot number and expiry. */
suppliesRouter.post(
  '/:id/receive',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(supplyReceiveSchema, req.body);
    assertNotFuture({ receivedAt: d.receivedAt });
    if (d.expiry && d.expiry <= d.receivedAt)
      throw badRequest('Validation failed', {
        fieldErrors: { expiry: ['Already expired on the day it was received'] },
      });
    const item = await prisma.supplyItem.findUnique({ where: { id } });
    if (!item || item.archived) throw notFound('Supply');
    const lot = await prisma.$transaction(async (tx) => {
      const l = await tx.supplyLot.create({
        data: {
          itemId: id,
          lotNo: d.lotNo ?? null,
          received: d.quantity,
          remaining: d.quantity,
          expiry: dateOnly(d.expiry) ?? null,
          receivedAt: dateOnly(d.receivedAt)!,
          source: d.source ?? null,
        },
      });
      await tx.supplyMovement.create({
        data: {
          itemId: id,
          lotId: l.id,
          type: 'RECEIVE',
          quantity: d.quantity,
          date: dateOnly(d.receivedAt)!,
          note: [d.lotNo && `Lot ${d.lotNo}`, d.source].filter(Boolean).join(' · ') || null,
          createdBy: req.user?.name,
        },
      });
      return l;
    });
    await logActivity(
      'supply',
      id,
      'received',
      `${item.code}: received ${d.quantity} ${item.unit}${d.lotNo ? ` (lot ${d.lotNo})` : ''}`,
      req.user?.name,
    );
    res.status(201).json(lot);
  }),
);

/** Stock that expired, spoiled, was used outside a service record, or a count correction. */
suppliesRouter.post(
  '/:id/adjust',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(supplyAdjustSchema, req.body);
    assertNotFuture({ date: d.date });
    const item = await prisma.supplyItem.findUnique({ where: { id }, include: { lots: true } });
    if (!item) throw notFound('Supply');
    const lots = d.lotId
      ? item.lots.filter((l) => l.id === d.lotId)
      : // Oldest expiry first, the same way stock is used.
        [...item.lots]
          .filter((l) => l.remaining > 0)
          .sort((a, b) => (ymd(a.expiry) ?? '9999').localeCompare(ymd(b.expiry) ?? '9999') || a.id - b.id);
    if (d.lotId && !lots.length)
      throw badRequest('Validation failed', { fieldErrors: { lotId: ['Choose a lot of this item'] } });
    const available = round(lots.reduce((a, l) => a + l.remaining, 0));
    if (d.type !== 'COUNT' && d.quantity > available)
      throw badRequest('Validation failed', {
        fieldErrors: {
          quantity: [`Only ${available} ${item.unit} on record${d.lotId ? ' in this lot' : ''}`],
        },
      });
    await prisma.$transaction(async (tx) => {
      if (d.type === 'COUNT') {
        const lot = lots[0];
        const diff = round(d.quantity - lot.remaining);
        if (diff === 0) return;
        await tx.supplyLot.update({ where: { id: lot.id }, data: { remaining: d.quantity } });
        await tx.supplyMovement.create({
          data: {
            itemId: id,
            lotId: lot.id,
            type: 'COUNT',
            quantity: diff,
            date: dateOnly(d.date)!,
            note: d.note ?? null,
            createdBy: req.user?.name,
          },
        });
        return;
      }
      let left = d.quantity;
      for (const lot of lots) {
        if (left <= 0) break;
        const take = round(Math.min(lot.remaining, left));
        if (take <= 0) continue;
        await tx.supplyLot.update({
          where: { id: lot.id },
          data: { remaining: round(lot.remaining - take) },
        });
        await tx.supplyMovement.create({
          data: {
            itemId: id,
            lotId: lot.id,
            type: d.type,
            quantity: -take,
            date: dateOnly(d.date)!,
            note: d.note ?? null,
            createdBy: req.user?.name,
          },
        });
        left = round(left - take);
      }
    });
    await logActivity(
      'supply',
      id,
      'stock changed',
      `${item.code}: ${SUPPLY_MOVEMENT_LABELS[d.type].toLowerCase()} ${d.type === 'COUNT' ? `→ ${d.quantity}` : d.quantity} ${item.unit}`,
      req.user?.name,
    );
    res.json({ ok: true });
  }),
);

/* ---------------- issuing to an activity, a barangay or a team ---------------- */

/** How much is still out (issued and not returned) for each place the item was issued to. */
async function outstanding(itemId: number) {
  const rows = await prisma.supplyMovement.groupBy({
    by: ['issuedTo', 'activityId'],
    where: { itemId, type: { in: ['ISSUE', 'UNUSED_BACK'] }, issuedTo: { not: null } },
    _sum: { quantity: true },
  });
  return rows
    .map((r) => ({ issuedTo: r.issuedTo!, activityId: r.activityId, out: round(-(r._sum.quantity ?? 0)) }))
    .filter((r) => r.out > 0);
}

suppliesRouter.get(
  '/:id/issued',
  ah(async (req, res) => res.json(await outstanding(idParam(req)))),
);

/** Release stock from the storeroom (oldest expiry first, expired lots skipped). */
suppliesRouter.post(
  '/:id/issue',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(supplyIssueSchema, req.body);
    assertNotFuture({ date: d.date });
    const item = await prisma.supplyItem.findUnique({ where: { id } });
    if (!item || item.archived) throw notFound('Supply');
    let issuedTo: string;
    let activityId: number | null = null;
    if (d.toKind === 'ACTIVITY') {
      const act = await prisma.vaccinationActivity.findUnique({ where: { id: d.activityId! } });
      if (!act || act.status === 'CANCELLED')
        throw badRequest('Validation failed', {
          fieldErrors: { activityId: ['Choose an activity that is not cancelled'] },
        });
      issuedTo = `${act.code}: ${act.title}`.slice(0, 160);
      activityId = act.id;
    } else if (d.toKind === 'BARANGAY') {
      if (!(BARANGAYS as readonly string[]).includes(d.barangay!))
        throw badRequest('Validation failed', { fieldErrors: { barangay: ['Choose the barangay'] } });
      issuedTo = `Barangay ${d.barangay}`;
    } else issuedTo = `Team: ${d.team}`.slice(0, 160);
    const day = dateOnly(d.date)!;
    const lots = await prisma.supplyLot.findMany({
      where: { itemId: id, remaining: { gt: 0 }, OR: [{ expiry: null }, { expiry: { gte: day } }] },
      orderBy: [{ expiry: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }, { id: 'asc' }],
    });
    const available = round(lots.reduce((a, l) => a + l.remaining, 0));
    if (d.quantity > available)
      throw badRequest('Validation failed', {
        fieldErrors: {
          quantity: [`Only ${available} ${item.unit} usable in stock (expired lots are not issued)`],
        },
      });
    await prisma.$transaction(async (tx) => {
      let left = d.quantity;
      for (const lot of lots) {
        if (left <= 0) break;
        const take = round(Math.min(lot.remaining, left));
        await tx.supplyLot.update({
          where: { id: lot.id },
          data: { remaining: round(lot.remaining - take) },
        });
        await tx.supplyMovement.create({
          data: {
            itemId: id,
            lotId: lot.id,
            type: 'ISSUE',
            quantity: -take,
            date: day,
            activityId,
            issuedTo,
            note: d.note ?? null,
            createdBy: req.user?.name,
          },
        });
        left = round(left - take);
      }
    });
    await logActivity(
      'supply',
      id,
      'issued',
      `${item.code}: ${d.quantity} ${item.unit} issued to ${issuedTo}`,
      req.user?.name,
    );
    res.status(201).json({ ok: true, issuedTo });
  }),
);

/** Unused stock brought back: it goes back into the lot it was last issued from. */
suppliesRouter.post(
  '/:id/return-issued',
  ah(async (req, res) => {
    const id = idParam(req);
    const d = parse(supplyReturnSchema, req.body);
    assertNotFuture({ date: d.date });
    const item = await prisma.supplyItem.findUnique({ where: { id } });
    if (!item) throw notFound('Supply');
    const out = (await outstanding(id)).find((r) => r.issuedTo === d.issuedTo);
    if (!out)
      throw badRequest('Validation failed', {
        fieldErrors: { issuedTo: ['Nothing of this item is out there'] },
      });
    if (d.quantity > out.out)
      throw badRequest('Validation failed', {
        fieldErrors: { quantity: [`Only ${out.out} ${item.unit} was issued there and not returned`] },
      });
    const last = await prisma.supplyMovement.findFirst({
      where: { itemId: id, type: 'ISSUE', issuedTo: d.issuedTo },
      orderBy: { id: 'desc' },
    });
    await prisma.$transaction(async (tx) => {
      if (last?.lotId) {
        const lot = await tx.supplyLot.findUniqueOrThrow({ where: { id: last.lotId } });
        await tx.supplyLot.update({
          where: { id: lot.id },
          data: { remaining: round(lot.remaining + d.quantity) },
        });
      }
      await tx.supplyMovement.create({
        data: {
          itemId: id,
          lotId: last?.lotId ?? null,
          type: 'UNUSED_BACK',
          quantity: d.quantity,
          date: dateOnly(d.date)!,
          activityId: out.activityId,
          issuedTo: d.issuedTo,
          note: d.note ?? null,
          createdBy: req.user?.name,
        },
      });
    });
    await logActivity(
      'supply',
      id,
      'returned',
      `${item.code}: ${d.quantity} ${item.unit} returned from ${d.issuedTo}`,
      req.user?.name,
    );
    res.status(201).json({ ok: true });
  }),
);

/* ---------------- resources of an activity: planned vs. issued vs. used ---------------- */

async function activityResources(activityId: number) {
  const act = await prisma.vaccinationActivity.findUnique({
    where: { id: activityId },
    include: { signups: true },
  });
  if (!act) throw notFound('Activity');
  const s = await getSettings();
  const stock = await stockSummary(true);
  const planSupplies = ((act.planSupplies as { itemId: number; quantity: number }[] | null) ?? []).filter(
    (p) => stock.some((x) => x.id === p.itemId),
  );
  const moves = await prisma.supplyMovement.groupBy({
    by: ['itemId', 'type'],
    where: { activityId, type: { in: ['ISSUE', 'UNUSED_BACK'] } },
    _sum: { quantity: true },
  });
  // Used: the heads served at the activity times what each head takes.
  const records = await prisma.vaccination.findMany({
    where: {
      id: { in: act.signups.map((x) => x.vaccinationId).filter((x): x is number => !!x) },
      voidedAt: null,
    },
    select: { serviceType: true, vaccine: true, count: true },
  });
  const used = new Map<number, number>();
  for (const r of records) {
    const it = await itemForService(prisma, r);
    if (it) used.set(it.id, round((used.get(it.id) ?? 0) + r.count * it.perHead));
  }
  const itemIds = [
    ...new Set([...planSupplies.map((p) => p.itemId), ...moves.map((m) => m.itemId), ...used.keys()]),
  ];
  const expectedHeads = act.signups.filter((x) => x.status !== 'CANCELLED').reduce((a, x) => a + x.heads, 0);
  const servedHeads = records.reduce((a, r) => a + r.count, 0);
  return {
    activityId,
    status: act.status,
    expectedHeads,
    servedHeads,
    staffNeeded: expectedHeads ? Math.max(1, Math.ceil(expectedHeads / (s.headsPerStaffPerDrive ?? 100))) : 0,
    staff: (act.planStaff as string[] | null) ?? [],
    equipment: act.equipment,
    supplies: itemIds.map((itemId) => {
      const it = stock.find((x) => x.id === itemId);
      const sum = (t: string) => moves.find((m) => m.itemId === itemId && m.type === t)?._sum.quantity ?? 0;
      const issued = round(-sum('ISSUE'));
      const returned = round(sum('UNUSED_BACK'));
      const u = used.get(itemId) ?? 0;
      return {
        itemId,
        name: it?.name ?? `Item #${itemId}`,
        unit: it?.unit ?? '',
        onHand: it?.onHand ?? 0,
        planned: planSupplies.find((p) => p.itemId === itemId)?.quantity ?? 0,
        issued,
        returned,
        used: u,
        // Still with the team: issued, not used and not returned.
        withTeam: round(Math.max(0, issued - returned - u)),
      };
    }),
  };
}

suppliesRouter.get(
  '/activity/:id/resources',
  ah(async (req, res) => res.json(await activityResources(idParam(req)))),
);

suppliesRouter.put(
  '/activity/:id/plan',
  ah(async (req, res) => {
    const d = parse(activityPlanSchema, req.body);
    const act = await prisma.vaccinationActivity.findUnique({ where: { id: idParam(req) } });
    if (!act) throw notFound('Activity');
    if (act.status === 'CANCELLED') throw badRequest('This activity was cancelled.');
    const ids = [...new Set(d.supplies.map((x) => x.itemId))];
    if (ids.length !== d.supplies.length)
      throw badRequest('Validation failed', { fieldErrors: { supplies: ['Each supply only once'] } });
    if (
      ids.length &&
      (await prisma.supplyItem.count({ where: { id: { in: ids }, archived: false } })) !== ids.length
    )
      throw badRequest('Validation failed', {
        fieldErrors: { supplies: ['Pick supplies from the Inventory'] },
      });
    await prisma.vaccinationActivity.update({
      where: { id: act.id },
      data: { planStaff: [...new Set(d.staff)], planSupplies: d.supplies, equipment: d.equipment ?? null },
    });
    await logActivity(
      'activity',
      act.id,
      'resources planned',
      `${d.staff.length} staff, ${d.supplies.length} supplies`,
      req.user?.name,
    );
    res.json(await activityResources(act.id));
  }),
);
