import { fmtDate, isoDate } from '@livestock/shared';
import { prisma } from '../db';
import { unaccounted } from './monitoring';
import { ymd } from '../lib/dates';
import { hotspots, targetProgress } from './insights';
import { manpower, supplyForecast } from './supplies';

/** One thing the office should decide or do, with the reason and where to do it. */
export interface Decision {
  level: 'urgent' | 'soon' | 'plan';
  area: 'Disease' | 'Vaccination' | 'Supplies' | 'Manpower' | 'Registry' | 'Missing livestock' | 'Monitoring';
  title: string;
  why: string;
  action: string;
  href: string;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const enc = encodeURIComponent;

/**
 * Decision support: reads the records and lists what needs a decision, most urgent first — disease
 * hotspots, overdue doses, low vaccination coverage, supplies, staffing, chipping, missing animals.
 */
export async function decisions(): Promise<Decision[]> {
  const today = isoDate();
  const out: Decision[] = [];
  const [hs, forecast, mp, targets] = await Promise.all([
    hotspots(),
    supplyForecast(),
    manpower(),
    targetProgress(Number(today.slice(0, 4))),
  ]);

  for (const h of hs.rows.filter((r) => r.level !== 'normal')) {
    out.push({
      level: h.level === 'hotspot' ? 'urgent' : 'soon',
      area: 'Disease',
      title: `${h.level === 'hotspot' ? 'Disease hotspot' : 'Cases rising'}: ${h.barangay}`,
      why: `${h.recent} case(s) in the last ${hs.windowDays} days (usual: ${h.baseline})${h.positive ? `, ${h.positive} confirmed positive` : ''} · ${h.diseases.join(', ')}`,
      action: 'Check the cases, visit the farms around them and plan a response',
      href: `/disease-monitoring?barangay=${enc(h.barangay)}`,
    });
  }

  // Doses already overdue, by barangay.
  const overdue = await prisma.vaccination.findMany({
    where: {
      voidedAt: null,
      reminderDone: false,
      nextDate: { lt: new Date(`${today}T00:00:00Z`), gte: new Date(`${addDays(today, -90)}T00:00:00Z`) },
      farm: { archived: false },
      OR: [
        { target: 'GROUP', group: { archived: false } },
        { target: 'ANIMAL', animal: { status: 'ACTIVE' } },
      ],
    },
    select: { count: true, farm: { select: { barangay: true } } },
  });
  const byBrgy = new Map<string, number>();
  for (const v of overdue) byBrgy.set(v.farm.barangay, (byBrgy.get(v.farm.barangay) ?? 0) + v.count);
  for (const [b, heads] of [...byBrgy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5))
    out.push({
      level: heads >= 20 ? 'urgent' : 'soon',
      area: 'Vaccination',
      title: `${b}: ${heads} head overdue for their next dose`,
      why: 'The next dose date on their service records has passed',
      action: `Schedule a drive in ${b}, or visit the farms`,
      href: '/vaccination-schedule',
    });

  // Vaccination coverage in the last 6 months, by barangay (barangays with at least 20 head).
  const since = new Date(`${addDays(today, -183)}T00:00:00Z`);
  const [groups, vax] = await Promise.all([
    prisma.populationGroup.findMany({
      where: { archived: false, farm: { archived: false } },
      select: { count: true, farm: { select: { barangay: true } } },
    }),
    prisma.vaccination.findMany({
      where: { voidedAt: null, serviceType: 'VACCINATION', date: { gte: since }, farm: { archived: false } },
      select: { count: true, farm: { select: { barangay: true } } },
    }),
  ]);
  const pop = new Map<string, number>();
  for (const g of groups) pop.set(g.farm.barangay, (pop.get(g.farm.barangay) ?? 0) + g.count);
  const given = new Map<string, number>();
  for (const v of vax) given.set(v.farm.barangay, (given.get(v.farm.barangay) ?? 0) + v.count);
  const low = [...pop.entries()]
    .filter(([, p]) => p >= 20)
    .map(([b, p]) => ({ b, p, pct: Math.min(100, Math.round(((given.get(b) ?? 0) / p) * 100)) }))
    .filter((x) => x.pct < 30)
    .sort((a, c) => a.pct - c.pct)
    .slice(0, 5);
  for (const x of low)
    out.push({
      level: 'plan',
      area: 'Vaccination',
      title: `Low vaccination in ${x.b}: about ${x.pct}%`,
      why: `${given.get(x.b) ?? 0} vaccinations for ${x.p} head in the last 6 months`,
      action: `Plan a vaccination drive in ${x.b}`,
      href: '/vaccination-schedule',
    });

  for (const t of targets.rows.filter((r) => !r.onTrack && r.target > 0))
    out.push({
      level: 'soon',
      area: 'Vaccination',
      title: `Behind the yearly target: ${t.vaccine} (${t.species})`,
      why: `${t.given} of ${t.target} done (${t.pct}%) with ${targets.yearElapsedPct}% of the year gone`,
      action: 'Add a drive or more farm visits for this target',
      href: '/analytics',
    });

  for (const f of forecast) {
    if (f.onHand <= 0 && (f.expected30 > 0 || f.reorder > 0))
      out.push({
        level: 'urgent',
        area: 'Supplies',
        title: `${f.name} is out of stock`,
        why: f.sources[0] ?? 'Used by scheduled work',
        action: `Order about ${f.reorder} ${f.unit}`,
        href: '/supplies/forecast',
      });
    else if (f.reorder > 0)
      out.push({
        level: f.runsOutOn && f.runsOutOn <= addDays(today, 30) ? 'urgent' : 'soon',
        area: 'Supplies',
        title: `Reorder ${f.name}`,
        why: f.runsOutOn
          ? `Stock (${f.onHand} ${f.unit}) runs out around ${fmtDate(f.runsOutOn)}`
          : `Below what the next 90 days need (${f.expected90} ${f.unit})`,
        action: `Order about ${f.reorder} ${f.unit}`,
        href: '/supplies/forecast',
      });
    if (f.expiredQty > 0)
      out.push({
        level: 'soon',
        area: 'Supplies',
        title: `${f.name}: ${f.expiredQty} ${f.unit} expired`,
        why: 'Expired stock is still counted on a lot',
        action: 'Record it as expired in Inventory',
        href: '/supplies',
      });
    else if (f.expiringSoonQty > 0)
      out.push({
        level: 'plan',
        area: 'Supplies',
        title: `${f.name}: ${f.expiringSoonQty} ${f.unit} expire by ${fmtDate(f.nextExpiry)}`,
        why: 'Use it before it expires',
        action: 'Use this lot first at the next drive',
        href: '/supplies',
      });
  }

  for (const d of mp.calendar.filter((c) => c.status === 'OVER'))
    out.push({
      level: 'urgent',
      area: 'Manpower',
      title: `${fmtDate(d.date)}: not enough field staff`,
      why: `${d.drives.length ? `Drive ${d.drives.join(', ')} needs ${d.staffAtDrives} staff; ` : ''}${d.visits} farm visit(s) planned`,
      action: 'Move a visit to another day or borrow staff',
      href: '/manpower',
    });

  // Tagged animals not scanned, served or checked for a long time, by barangay.
  const lost = await unaccounted();
  const seenBy = new Map<string, number>();
  for (const a of lost.animals) seenBy.set(a.barangay, (seenBy.get(a.barangay) ?? 0) + 1);
  for (const [b, n] of [...byBrgy.entries()].sort((a, c) => c[1] - a[1]).slice(0, 3))
    out.push({
      level: n >= 5 ? 'soon' : 'plan',
      area: 'Monitoring',
      title: `${b}: ${n} tagged animal${n === 1 ? '' : 's'} not seen in over ${lost.days} days`,
      why: 'They may have been sold, slaughtered, lost or moved without a record',
      action: `Do a field audit of the farms in ${b} (scan every tag)`,
      href: '/checks',
    });

  // Tagged animals still without an RFID chip, by barangay.
  const unchipped = await prisma.animal.findMany({
    where: { status: 'ACTIVE', chip: null },
    select: { group: { select: { farm: { select: { barangay: true } } } } },
  });
  const noChip = new Map<string, number>();
  for (const a of unchipped) noChip.set(a.group.farm.barangay, (noChip.get(a.group.farm.barangay) ?? 0) + 1);
  for (const [b, n] of [...noChip.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, c) => c[1] - a[1])
    .slice(0, 3))
    out.push({
      level: 'plan',
      area: 'Registry',
      title: `${b}: ${n} tagged animals without an RFID chip`,
      why: 'Chipped animals are found by scanning (missing, stray and service records)',
      action: `Plan an RFID chipping drive in ${b}`,
      href: '/vaccination-schedule',
    });

  const missing = await prisma.missingReport.findMany({
    where: { status: 'MISSING' },
    select: { lastSeenAt: true, barangay: true },
  });
  if (missing.length) {
    const old = missing.filter((m) => ymd(m.lastSeenAt)! < addDays(today, -30)).length;
    out.push({
      level: 'soon',
      area: 'Missing livestock',
      title: `${missing.length} missing animal(s) not yet found`,
      why: `In ${[...new Set(missing.map((m) => m.barangay))].join(', ')}${old ? ` · ${old} missing for over 30 days` : ''}`,
      action: 'Scan every stray found; close reports that will not be found',
      href: '/missing',
    });
  }

  // Farms whose head count is out of date this month, by barangay.
  const month = today.slice(0, 7);
  const stale = await prisma.farm.findMany({
    where: {
      archived: false,
      groups: { some: { archived: false, OR: [{ lastVerified: null }, { lastVerified: { lt: month } }] } },
    },
    select: { barangay: true },
  });
  if (stale.length >= 5) {
    const counts = new Map<string, number>();
    for (const f of stale) counts.set(f.barangay, (counts.get(f.barangay) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, c) => c[1] - a[1]).slice(0, 3);
    out.push({
      level: 'plan',
      area: 'Registry',
      title: `${stale.length} farms not counted this month`,
      why: `Most in ${top.map(([b, n]) => `${b} (${n})`).join(', ')}`,
      action: 'Remind the owners to send the monthly count in the owner app, or visit',
      href: '/population',
    });
  }

  const rank = { urgent: 0, soon: 1, plan: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
