import {
  ACTIVITY_KIND_LABELS,
  SERVICE_TYPE_LABELS,
  isoDate,
  type ActivityKind,
  type ServiceType,
} from '@livestock/shared';
import { prisma, type Prisma } from '../db';
import { ymd } from '../lib/dates';
import { getSettings } from './settings';

type Tx = Prisma.TransactionClient;
const round = (n: number) => Math.round(n * 100) / 100;
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** The supply a service record uses: same product name (and service, when the item names one). */
export async function itemForService(
  tx: Tx | typeof prisma,
  v: { serviceType: string; vaccine: string | null },
) {
  if (!v.vaccine) return null;
  const items = await tx.supplyItem.findMany({ where: { archived: false, productName: { not: null } } });
  const want = norm(v.vaccine);
  return (
    items.find((i) => norm(i.productName) === want && i.serviceType === v.serviceType) ??
    items.find((i) => norm(i.productName) === want && !i.serviceType) ??
    null
  );
}

/**
 * Takes what a service used out of stock, oldest expiry first (expired lots are skipped). When stock
 * on record runs short, the rest is still written down (flagged) so the count can be corrected.
 */
export async function useForService(
  tx: Tx,
  v: { id: number; code: string; serviceType: string; vaccine: string | null; count: number; date: Date },
  by?: string | null,
  activityId?: number,
) {
  const item = await itemForService(tx, v);
  if (!item) return null;
  // At an activity the team was issued this supply: it already left the storeroom, so the
  // storeroom stock is not taken again (unused stock is returned after the activity).
  if (
    activityId &&
    (await tx.supplyMovement.count({ where: { activityId, itemId: item.id, type: 'ISSUE' } }))
  )
    return null;
  const need = round(v.count * item.perHead);
  if (need <= 0) return null;
  const day = ymd(v.date)!;
  const lots = await tx.supplyLot.findMany({
    where: { itemId: item.id, remaining: { gt: 0 }, OR: [{ expiry: null }, { expiry: { gte: v.date } }] },
    orderBy: [{ expiry: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }, { id: 'asc' }],
  });
  let left = need;
  for (const lot of lots) {
    if (left <= 0) break;
    const take = round(Math.min(lot.remaining, left));
    await tx.supplyLot.update({ where: { id: lot.id }, data: { remaining: round(lot.remaining - take) } });
    await tx.supplyMovement.create({
      data: {
        itemId: item.id,
        lotId: lot.id,
        type: 'USE',
        quantity: -take,
        date: v.date,
        vaccinationId: v.id,
        note: `${v.code}: ${SERVICE_TYPE_LABELS[v.serviceType as ServiceType] ?? 'Service'} for ${v.count} head`,
        createdBy: by ?? null,
      },
    });
    left = round(left - take);
  }
  if (left > 0)
    await tx.supplyMovement.create({
      data: {
        itemId: item.id,
        type: 'USE',
        quantity: -left,
        date: v.date,
        vaccinationId: v.id,
        note: `${v.code}: used ${left} ${item.unit} more than the stock on record — count the stock`,
        createdBy: by ?? null,
      },
    });
  return {
    item: item.name,
    unit: item.unit,
    used: need,
    short: left,
    warning:
      left > 0
        ? `${item.name}: the stock on record ran out (${left} ${item.unit} not covered). Receive the delivery or count the stock in Inventory.`
        : null,
    day,
  };
}

/** Gives back what a service took (the service was voided, or its product or head count changed). */
export async function returnForService(tx: Tx, vaccinationId: number, why: string, by?: string | null) {
  const moves = await tx.supplyMovement.findMany({ where: { vaccinationId } });
  // Per lot, what is still taken (USE minus earlier RETURNs).
  const byLot = new Map<string, { itemId: number; lotId: number | null; qty: number }>();
  for (const m of moves) {
    const key = `${m.itemId}|${m.lotId ?? ''}`;
    const cur = byLot.get(key) ?? { itemId: m.itemId, lotId: m.lotId, qty: 0 };
    cur.qty = round(cur.qty + m.quantity);
    byLot.set(key, cur);
  }
  for (const x of byLot.values()) {
    if (x.qty >= 0) continue;
    const back = -x.qty;
    if (x.lotId) {
      const lot = await tx.supplyLot.findUnique({ where: { id: x.lotId } });
      if (lot)
        await tx.supplyLot.update({
          where: { id: lot.id },
          data: { remaining: round(lot.remaining + back) },
        });
    }
    await tx.supplyMovement.create({
      data: {
        itemId: x.itemId,
        lotId: x.lotId,
        type: 'RETURN',
        quantity: back,
        date: new Date(`${isoDate()}T00:00:00Z`),
        vaccinationId,
        note: why,
        createdBy: by ?? null,
      },
    });
  }
}

/** Stock of every item: on hand, usable (not expired), expiring soon, and its status. */
export async function stockSummary(includeArchived = false) {
  const today = isoDate();
  const soon = addDays(today, 60);
  const items = await prisma.supplyItem.findMany({
    where: includeArchived ? {} : { archived: false },
    include: { lots: true },
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
  return items.map((i) => {
    const live = i.lots.filter((l) => l.remaining > 0);
    const usable = live.filter((l) => !l.expiry || ymd(l.expiry)! >= today);
    const expired = live.filter((l) => l.expiry && ymd(l.expiry)! < today);
    const expiringSoon = usable.filter((l) => l.expiry && ymd(l.expiry)! <= soon);
    const onHand = round(usable.reduce((a, l) => a + l.remaining, 0));
    const nextExpiry = usable
      .map((l) => ymd(l.expiry))
      .filter(Boolean)
      .sort()[0] as string | undefined;
    const status = onHand <= 0 ? 'OUT' : onHand <= i.reorderLevel ? 'LOW' : 'OK';
    return {
      id: i.id,
      code: i.code,
      name: i.name,
      category: i.category,
      unit: i.unit,
      perHead: i.perHead,
      serviceType: i.serviceType,
      productName: i.productName,
      reorderLevel: i.reorderLevel,
      remarks: i.remarks,
      archived: i.archived,
      onHand,
      expiredQty: round(expired.reduce((a, l) => a + l.remaining, 0)),
      expiringSoonQty: round(expiringSoon.reduce((a, l) => a + l.remaining, 0)),
      nextExpiry: nextExpiry ?? null,
      status,
      headsLeft: i.perHead > 0 ? Math.floor(onHand / i.perHead) : null,
    };
  });
}

/**
 * Supply forecast: what the next 30, 60 and 90 days will likely use, from the work already on the
 * calendar (doses due, drives, owner requests) and the office's usual use in the last 3 months.
 */
export async function supplyForecast() {
  const today = isoDate();
  const stock = await stockSummary();
  const since = new Date(`${addDays(today, -90)}T00:00:00Z`);
  const end90 = addDays(today, 90);
  const [uses, due, activities, requests, groups] = await Promise.all([
    prisma.supplyMovement.groupBy({
      by: ['itemId'],
      where: { type: { in: ['USE', 'RETURN', 'ISSUE', 'UNUSED_BACK'] }, date: { gte: since } },
      _sum: { quantity: true },
    }),
    prisma.vaccination.findMany({
      where: {
        voidedAt: null,
        reminderDone: false,
        nextDate: { gte: new Date(`${addDays(today, -14)}T00:00:00Z`), lte: new Date(`${end90}T00:00:00Z`) },
        farm: { archived: false },
      },
      select: { serviceType: true, vaccine: true, count: true, nextDate: true },
    }),
    prisma.vaccinationActivity.findMany({
      where: { status: { in: ['SCHEDULED', 'ONGOING'] }, date: { lte: new Date(`${end90}T00:00:00Z`) } },
      include: { signups: { where: { status: { not: 'CANCELLED' } } } },
    }),
    prisma.serviceRequest.findMany({
      where: { status: { in: ['REQUESTED', 'APPROVED', 'SCHEDULED', 'ONGOING'] } },
      select: { serviceType: true, farmId: true, species: true, scheduledDate: true, preferredDate: true },
    }),
    prisma.populationGroup.findMany({
      where: { archived: false, farm: { archived: false } },
      select: { farmId: true, species: true, count: true, farm: { select: { barangay: true } } },
    }),
  ]);
  const within = (d: string | null | undefined, days: number) => !!d && d <= addDays(today, days);
  return stock.map((s) => {
    const avgMonthly = round(-(uses.find((u) => u.itemId === s.id)?._sum.quantity ?? 0) / 3);
    const sources: string[] = [];
    const planned = { 30: 0, 60: 0, 90: 0 } as Record<30 | 60 | 90, number>;
    const add = (date: string | null, qty: number) => {
      for (const h of [30, 60, 90] as const) if (!date || within(date, h)) planned[h] += qty;
    };
    const matches = (serviceType: string, product: string | null) =>
      (!s.serviceType || s.serviceType === serviceType) && norm(product) === norm(s.productName);
    // Next doses already due on the farms' records.
    const dueRows = due.filter((d) => s.productName && matches(d.serviceType, d.vaccine));
    if (dueRows.length) {
      const heads = dueRows.reduce((a, d) => a + d.count, 0);
      for (const d of dueRows) add(ymd(d.nextDate), d.count * s.perHead);
      sources.push(`${heads} head due for their next dose`);
    }
    // Drives on the calendar: the heads signed up, or the barangay's livestock when nobody signed up yet.
    for (const a of activities) {
      const kindType = a.kind === 'DEWORMING' ? 'DEWORMING' : a.kind === 'VACCINATION' ? 'VACCINATION' : null;
      if (!kindType || !s.productName || !matches(kindType, a.vaccine)) continue;
      const signed = a.signups.reduce((x, y) => x + y.heads, 0);
      const est = signed
        ? signed
        : groups
            .filter(
              (g) =>
                (a.barangay === 'ALL' || g.farm.barangay === a.barangay) &&
                (a.species === 'All' || g.species === a.species),
            )
            .reduce((x, g) => x + g.count, 0);
      add(ymd(a.date), est * s.perHead);
      sources.push(
        `${ACTIVITY_KIND_LABELS[a.kind as ActivityKind] ?? a.title} ${ymd(a.date)}: ${signed ? `${signed} head signed up` : `about ${est} head in the area`}`,
      );
    }
    // Owner requests for this kind of service (the farm's head of that species).
    if (s.serviceType) {
      const reqs = requests.filter((r) => r.serviceType === s.serviceType);
      if (reqs.length) {
        let heads = 0;
        for (const r of reqs) {
          const h = groups
            .filter((g) => g.farmId === r.farmId && (!r.species || g.species === r.species))
            .reduce((x, g) => x + g.count, 0);
          heads += h;
          add(ymd(r.scheduledDate) ?? ymd(r.preferredDate) ?? today, h * s.perHead);
        }
        if (heads) sources.push(`${reqs.length} owner request(s), about ${heads} head`);
      }
    }
    const expected = (days: 30 | 60 | 90) => round(Math.max(planned[days], (avgMonthly * days) / 30));
    const e30 = expected(30);
    const e60 = expected(60);
    const e90 = expected(90);
    const daily = Math.max(e90 / 90, avgMonthly / 30);
    const runsOutOn = daily > 0 ? addDays(today, Math.floor(s.onHand / daily)) : null;
    const reorder = Math.max(0, Math.ceil(e90 + s.reorderLevel - s.onHand));
    if (avgMonthly) sources.push(`Usual use: about ${avgMonthly} ${s.unit} a month (last 3 months)`);
    return {
      ...s,
      avgMonthly,
      expected30: e30,
      expected60: e60,
      expected90: e90,
      runsOutOn: runsOutOn && runsOutOn <= end90 ? runsOutOn : null,
      reorder,
      sources,
    };
  });
}

/**
 * Manpower: field staff, the work planned for each of the next 14 days against what they can do, and
 * how many staff each upcoming drive needs.
 */
export async function manpower() {
  const today = isoDate();
  const s = await getSettings();
  const days = 14;
  const end = addDays(today, days);
  const [staff, activities, requests, recentServices, recentVisits] = await Promise.all([
    prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: ['VETERINARIAN', 'TECHNICIAN'] } },
      select: { id: true, name: true, role: true, title: true },
      orderBy: { name: 'asc' },
    }),
    prisma.vaccinationActivity.findMany({
      where: {
        status: { in: ['SCHEDULED', 'ONGOING'] },
        date: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${end}T00:00:00Z`) },
      },
      include: { signups: { where: { status: { not: 'CANCELLED' } } } },
      orderBy: { date: 'asc' },
    }),
    prisma.serviceRequest.findMany({
      where: {
        status: { in: ['SCHEDULED', 'ONGOING'] },
        scheduledDate: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${end}T00:00:00Z`) },
      },
      select: { scheduledDate: true },
    }),
    prisma.vaccination.groupBy({
      by: ['administeredBy'],
      where: { voidedAt: null, date: { gte: new Date(`${addDays(today, -30)}T00:00:00Z`) } },
      _count: { _all: true },
      _sum: { count: true },
    }),
    prisma.farmVisit.groupBy({
      by: ['visitedBy'],
      where: { voidedAt: null, date: { gte: new Date(`${addDays(today, -30)}T00:00:00Z`) } },
      _count: { _all: true },
    }),
  ]);
  const perStaff = s.visitsPerStaffPerDay ?? 4;
  const capacity = Math.max(1, staff.length) * perStaff;
  const headsPerStaff = s.headsPerStaffPerDrive ?? 100;
  const drives = activities.map((a) => {
    const heads = a.signups.reduce((x, y) => x + y.heads, 0);
    const need = Math.max(2, Math.ceil(heads / headsPerStaff));
    return {
      id: a.id,
      code: a.code,
      title: a.title,
      kindLabel: ACTIVITY_KIND_LABELS[a.kind as ActivityKind] ?? a.kind,
      date: ymd(a.date)!,
      barangay: a.barangay,
      heads,
      staffNeeded: need,
      short: Math.max(0, need - staff.length),
    };
  });
  const calendar = Array.from({ length: days + 1 }, (_, i) => addDays(today, i))
    .filter((d) => {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      return wd !== 0 && wd !== 6;
    })
    .map((d) => {
      const dayDrives = drives.filter((x) => x.date === d);
      const visits = requests.filter((r) => ymd(r.scheduledDate) === d).length;
      // Staff at a drive cannot do farm visits that day.
      const atDrives = Math.min(
        staff.length,
        dayDrives.reduce((a, x) => a + x.staffNeeded, 0),
      );
      const free = Math.max(0, staff.length - atDrives) * perStaff;
      const status =
        visits > free || dayDrives.some((x) => x.short > 0)
          ? 'OVER'
          : visits >= free * 0.75 && visits > 0
            ? 'BUSY'
            : 'OK';
      return {
        date: d,
        drives: dayDrives.map((x) => x.code),
        staffAtDrives: atDrives,
        visits,
        freeSlots: Math.max(0, free - visits),
        status,
      };
    });
  return {
    staff: staff.map((u) => ({
      ...u,
      services30: recentServices.find((r) => r.administeredBy === u.name)?._count._all ?? 0,
      heads30: recentServices.find((r) => r.administeredBy === u.name)?._sum.count ?? 0,
      visits30: recentVisits.find((r) => r.visitedBy === u.name)?._count._all ?? 0,
    })),
    perStaff,
    capacity,
    headsPerStaff,
    drives,
    calendar,
  };
}
