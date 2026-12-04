import { Router } from 'express';
import {
  SUPPLY_MOVEMENT_LABELS,
  supplyAdjustSchema,
  supplyItemSchema,
  supplyReceiveSchema,
} from '@livestock/shared';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { assertNotFuture, dateOnly, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse } from '../lib/http';
import { manpower, stockSummary, supplyForecast } from '../services/supplies';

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
