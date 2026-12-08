import { Router } from 'express';
import {
  SERVICE_TYPE_LABELS,
  fmtFee,
  offeringSchema,
  offeringUpdateSchema,
  type ServiceType,
} from '@livestock/shared';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { ah, badRequest, idParam, notFound, parse } from '../lib/http';
import { stockSummary } from '../services/supplies';
import { requireReviewer } from '../auth/auth';

/** Service Catalog (Service Availment): what the office offers, with requirements, fee and supplies. */
export const offeringsRouter = Router();

type Offering = Awaited<ReturnType<typeof prisma.serviceOffering.findFirstOrThrow>>;
type Stock = Awaited<ReturnType<typeof stockSummary>>;

/**
 * Available or temporarily unavailable: switched off by the office, or every supply it uses is out
 * of stock. Owners only see the word and the reason, never the stock numbers.
 */
export function availabilityOf(o: Offering, stock: Stock) {
  if (!o.available)
    return {
      available: false,
      reason: o.unavailableReason ?? 'Temporarily unavailable',
      outOfSupplies: false,
    };
  const ids = (o.supplyItemIds as number[] | null) ?? [];
  const items = stock.filter((s) => ids.includes(s.id) && !s.archived);
  if (items.length && items.every((s) => s.onHand <= 0))
    return {
      available: false,
      reason: 'Supplies have run out. The office is restocking.',
      outOfSupplies: true,
    };
  return { available: true, reason: null, outOfSupplies: false };
}

export function serializeOffering(o: Offering, stock: Stock, staff = true) {
  const a = availabilityOf(o, stock);
  const ids = (o.supplyItemIds as number[] | null) ?? [];
  return {
    id: o.id,
    code: o.code,
    name: o.name,
    serviceType: o.serviceType,
    serviceTypeLabel: SERVICE_TYPE_LABELS[o.serviceType as ServiceType] ?? o.serviceType,
    description: o.description,
    requirements: o.requirements,
    fee: o.fee,
    feeLabel: fmtFee(o.fee),
    species: (o.species as string[] | null) ?? [],
    ownerCanRequest: o.ownerCanRequest,
    isAvailable: a.available,
    availabilityReason: a.reason,
    ...(staff
      ? {
          available: o.available,
          unavailableReason: o.unavailableReason,
          outOfSupplies: a.outOfSupplies,
          supplyItemIds: ids,
          supplies: stock
            .filter((s) => ids.includes(s.id))
            .map((s) => ({ id: s.id, name: s.name, unit: s.unit, onHand: s.onHand, status: s.status })),
          sortOrder: o.sortOrder,
          archived: o.archived,
        }
      : {}),
  };
}

export async function offeringsFor(staff: boolean, includeArchived = false) {
  const [rows, stock] = await Promise.all([
    prisma.serviceOffering.findMany({
      where: includeArchived ? {} : { archived: false, ...(staff ? {} : { ownerCanRequest: true }) },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    stockSummary(true),
  ]);
  return rows.map((o) => serializeOffering(o, stock, staff));
}

/** The offering an owner picked, checked: it must exist, be requestable and available now. */
export async function checkOffering(offeringId: number, species?: string | null) {
  const o = await prisma.serviceOffering.findUnique({ where: { id: offeringId } });
  const fail = (msg: string) => badRequest('Validation failed', { fieldErrors: { offeringId: [msg] } });
  if (!o || o.archived || !o.ownerCanRequest) throw fail('Select a service from the list');
  const a = availabilityOf(o, await stockSummary(true));
  if (!a.available) throw fail(`${o.name} is temporarily unavailable: ${a.reason}`);
  const sp = (o.species as string[] | null) ?? [];
  if (species && sp.length && !sp.includes(species))
    throw badRequest('Validation failed', {
      fieldErrors: { species: [`${o.name} is for ${sp.join(' and ')} only`] },
    });
  return o;
}

offeringsRouter.get(
  '/',
  ah(async (req, res) => {
    res.json(await offeringsFor(true, req.query.archived === '1'));
  }),
);

async function checkSupplies(ids: number[]) {
  if (!ids.length) return;
  const found = await prisma.supplyItem.count({ where: { id: { in: ids } } });
  if (found !== new Set(ids).size)
    throw badRequest('Validation failed', {
      fieldErrors: { supplyItemIds: ['Pick supplies from the Inventory'] },
    });
}

offeringsRouter.post(
  '/',
  requireReviewer,
  ah(async (req, res) => {
    const d = parse(offeringSchema, req.body);
    await checkSupplies(d.supplyItemIds);
    if (await prisma.serviceOffering.findFirst({ where: { name: d.name, archived: false } }))
      throw badRequest('Validation failed', {
        fieldErrors: { name: ['A service with this name is already in the catalog'] },
      });
    // No order given: it goes at the end of the list.
    if (!d.sortOrder)
      d.sortOrder =
        ((await prisma.serviceOffering.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1;
    const o = await prisma.$transaction(async (tx) => {
      const c = await tx.serviceOffering.create({
        data: {
          ...d,
          code: tempCode(),
          unavailableReason: d.available ? null : (d.unavailableReason ?? null),
        },
      });
      const o = await tx.serviceOffering.update({
        where: { id: c.id },
        data: { code: displayCode('SVC', c.id) },
      });
      await logActivity(
        'serviceOffering',
        o.id,
        'added',
        `${o.name} added to the Service Catalog`,
        req.user?.name,
        tx,
      );
      return o;
    });
    res.status(201).json(serializeOffering(o, await stockSummary(true)));
  }),
);

offeringsRouter.patch(
  '/:id',
  requireReviewer,
  ah(async (req, res) => {
    const d = parse(offeringUpdateSchema, req.body);
    const before = await prisma.serviceOffering.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Service');
    if (d.supplyItemIds) await checkSupplies(d.supplyItemIds);
    if (
      d.name &&
      d.name !== before.name &&
      (await prisma.serviceOffering.findFirst({
        where: { name: d.name, archived: false, id: { not: before.id } },
      }))
    )
      throw badRequest('Validation failed', {
        fieldErrors: { name: ['A service with this name is already in the catalog'] },
      });
    const available = d.available ?? before.available;
    const o = await prisma.serviceOffering.update({
      where: { id: before.id },
      data: {
        ...d,
        unavailableReason: available ? null : (d.unavailableReason ?? before.unavailableReason),
      },
    });
    const what =
      d.archived !== undefined && d.archived !== before.archived
        ? d.archived
          ? 'removed from the catalog'
          : 'put back in the catalog'
        : d.available !== undefined && d.available !== before.available
          ? d.available
            ? 'marked available'
            : `marked temporarily unavailable${o.unavailableReason ? `: ${o.unavailableReason}` : ''}`
          : 'details updated';
    await logActivity('serviceOffering', o.id, 'updated', `${o.name} ${what}`, req.user?.name);
    res.json(serializeOffering(o, await stockSummary(true)));
  }),
);
