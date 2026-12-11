import { Router, type Request } from 'express';
import {
  ACTIVITY_KIND_LABELS,
  FIXED_HOLIDAYS,
  LARGE_RUMINANT_SERVICES,
  SERVICE_TYPE_LABELS,
  fmtChip,
  fmtDate,
  isLargeRuminant,
  isoDate,
  serveBatchSchema,
  vaccinationCreateSchema,
  type ActivityKind,
  type DateSuggestion,
  type ServiceType,
} from '@livestock/shared';
import { prisma } from '../db';
import { ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse, qstr } from '../lib/http';
import { getSettings } from '../services/settings';
import { createServiceRecord, liveReminder } from './vaccinations';

/**
 * Service Availment: Scan & Serve (scan an animal, see what it is due for, record the service) and
 * suggested dates for services owners ask for.
 */
export const serveRouter = Router();

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayName = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });

/** Everything the Scan & Serve screen shows for one animal: who owns it, what it got, what is due. */
export async function animalServiceStatus(id: number) {
  const a = await prisma.animal.findUnique({
    where: { id },
    include: { group: { include: { farm: { include: { owner: true } } } }, chip: true },
  });
  if (!a) throw notFound('Animal');
  const today = isoDate();
  // Its own records, plus those given to its whole group (a herd deworming counts for it too).
  const records = await prisma.vaccination.findMany({
    where: { voidedAt: null, OR: [{ animalId: id }, { groupId: a.groupId }] },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: 30,
  });
  const due = await prisma.vaccination.findMany({
    where: {
      voidedAt: null,
      reminderDone: false,
      nextDate: { not: null },
      ...liveReminder,
      OR: [{ animalId: id }, { groupId: a.groupId }],
    },
    orderBy: { nextDate: 'asc' },
  });
  const last = (t: ServiceType) => records.find((r) => r.serviceType === t);
  return {
    animal: {
      id: a.id,
      code: a.code,
      earTag: a.earTag,
      chip: a.chip ? fmtChip(a.chip.number) : null,
      species: a.species,
      sex: a.sex,
      breed: a.breed,
      status: a.status,
      health: a.health,
      farmId: a.group.farm.id,
      farmName: a.group.farm.name,
      barangay: a.group.farm.barangay,
      ownerId: a.group.farm.owner.id,
      ownerName: a.group.farm.owner.fullName,
      ownerContact: a.group.farm.owner.contact,
      largeRuminant: isLargeRuminant(a.species),
    },
    due: due.map((v) => ({
      id: v.id,
      serviceType: v.serviceType,
      label: `${SERVICE_TYPE_LABELS[v.serviceType as ServiceType] ?? v.serviceType}${v.vaccine ? ` · ${v.vaccine}` : ''}`,
      vaccine: v.vaccine,
      nextDate: ymd(v.nextDate),
      doseNumber: v.doseNumber + 1,
      overdue: ymd(v.nextDate)! < today,
      dueSoon: ymd(v.nextDate)! <= addDays(today, 14),
    })),
    lastDeworming: ymd(last('DEWORMING')?.date) ?? null,
    lastVaccination: last('VACCINATION')
      ? { date: ymd(last('VACCINATION')!.date), vaccine: last('VACCINATION')!.vaccine }
      : null,
    history: records.slice(0, 8).map((r) => ({
      id: r.id,
      date: ymd(r.date),
      label: `${SERVICE_TYPE_LABELS[r.serviceType as ServiceType] ?? r.serviceType}${r.vaccine ? ` · ${r.vaccine}` : ''}`,
      forWhole: r.target === 'GROUP',
      by: r.administeredBy,
    })),
  };
}

serveRouter.get(
  '/animal/:id',
  ah(async (req, res) => res.json(await animalServiceStatus(idParam(req)))),
);

/**
 * One service for every scanned animal (e.g. 12 cattle vaccinated in a row). Every animal is checked
 * first, so nothing is saved when one of them cannot get the service.
 */
serveRouter.post(
  '/batch',
  ah(async (req, res) => {
    const { animalIds } = parse(serveBatchSchema, req.body);
    const ids = [...new Set(animalIds)];
    const animals = await prisma.animal.findMany({ where: { id: { in: ids } }, include: { group: true } });
    if (animals.length !== ids.length) throw badRequest('One of the scanned animals was not found.');
    const serviceType = String(req.body.serviceType ?? '') as ServiceType;
    const problems = animals.flatMap((a) =>
      a.status !== 'ACTIVE'
        ? [`${a.code} is ${a.status.toLowerCase()}`]
        : LARGE_RUMINANT_SERVICES.includes(serviceType) && !isLargeRuminant(a.species)
          ? [`${a.code} is a ${a.species.toLowerCase()} (this service is for cattle and carabao)`]
          : [],
    );
    if (problems.length) throw badRequest(`Remove these from the list first: ${problems.join('; ')}.`);
    // The same checks as the Record Service form, for each animal.
    const inputs = animals.map((a) =>
      parse(vaccinationCreateSchema, {
        ...req.body,
        farmId: a.group.farmId,
        target: 'ANIMAL',
        animalId: a.id,
        groupId: undefined,
        count: 1,
      }),
    );
    const saved = [];
    for (const d of inputs) saved.push(await createServiceRecord(d, req.user?.name));
    res.status(201).json({
      saved: saved.length,
      codes: saved.map((v) => v.code),
      // The last record shows whether the stock ran out along the way.
      supplyWarning:
        saved
          .map((v) => v.supplyWarning)
          .filter(Boolean)
          .pop() ?? null,
    });
  }),
);

/**
 * Suggested dates for a service: working days only (no weekends or holidays), on a day the field
 * staff still have room, preferring days the team is already in the same barangay and the day the
 * next dose is due.
 */
export async function suggestDates(opts: {
  barangay: string;
  serviceType?: string | null;
  species?: string | null;
  farmId?: number | null;
  from?: string;
  days?: number;
}): Promise<{ suggestions: DateSuggestion[]; dueDate: string | null; capacity: number; staff: number }> {
  const s = await getSettings();
  const start = opts.from && opts.from > isoDate() ? opts.from : addDays(isoDate(), 1);
  const days = Math.min(opts.days ?? 21, 60);
  const end = addDays(start, days);
  const extra = new Set(
    (s.extraHolidays ?? '')
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)),
  );
  const staff = await prisma.user.count({
    where: { status: 'ACTIVE', role: { in: ['VETERINARIAN', 'TECHNICIAN'] } },
  });
  const capacity = Math.max(1, staff) * (s.visitsPerStaffPerDay ?? 4);
  const [activities, requests, dueRow, dues] = await Promise.all([
    prisma.vaccinationActivity.findMany({
      where: { status: { in: ['SCHEDULED', 'ONGOING'] }, date: { gte: new Date(start), lte: new Date(end) } },
    }),
    prisma.serviceRequest.findMany({
      where: {
        status: { in: ['SCHEDULED', 'ONGOING'] },
        scheduledDate: { gte: new Date(start), lte: new Date(end) },
      },
    }),
    opts.farmId && opts.serviceType
      ? prisma.vaccination.findFirst({
          where: {
            farmId: opts.farmId,
            serviceType: opts.serviceType,
            voidedAt: null,
            reminderDone: false,
            nextDate: { not: null },
            ...liveReminder,
          },
          orderBy: { nextDate: 'asc' },
        })
      : null,
    // Doses due (shown on the Service Schedule calendar): each farm due is a visit for the team.
    prisma.vaccination.findMany({
      where: {
        voidedAt: null,
        reminderDone: false,
        nextDate: { gte: new Date(start), lte: new Date(end) },
        ...liveReminder,
      },
      select: { farmId: true, nextDate: true },
    }),
  ]);
  const reqFarms = new Map(
    (
      await prisma.farm.findMany({
        where: { id: { in: requests.map((r) => r.farmId) } },
        select: { id: true, barangay: true },
      })
    ).map((f) => [f.id, f.barangay]),
  );
  const dueDate = ymd(dueRow?.nextDate) ?? null;
  const out: (DateSuggestion & { score: number })[] = [];
  for (let i = 0; i <= days; i++) {
    const d = addDays(start, i);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (FIXED_HOLIDAYS[d.slice(5)] || extra.has(d)) continue;
    const acts = activities.filter((a) => ymd(a.date) === d);
    const reqs = requests.filter((r) => ymd(r.scheduledDate) === d);
    const dueFarms = new Set(dues.filter((v) => ymd(v.nextDate) === d).map((v) => v.farmId)).size;
    // The same things as the calendar: an activity takes about three farm visits' worth of the
    // team's day; each scheduled visit and each farm with a dose due is one visit.
    const load = acts.length * 3 + reqs.length + dueFarms;
    if (load >= capacity) continue;
    const reasons: string[] = [];
    let score = 100 - i * 2 - load * 3;
    const sameAct = acts.find(
      (a) =>
        (a.barangay === opts.barangay || a.barangay === 'ALL') &&
        (!opts.species || a.species === 'All' || a.species === opts.species),
    );
    if (sameAct) {
      score += 40;
      reasons.push(
        `The team is already in ${opts.barangay} for ${ACTIVITY_KIND_LABELS[sameAct.kind as ActivityKind] ?? sameAct.title} (${sameAct.code})`,
      );
    }
    const nearby = reqs.filter((r) => reqFarms.get(r.farmId) === opts.barangay).length;
    if (nearby) {
      score += 20 + nearby * 5;
      reasons.push(`${nearby} other visit${nearby === 1 ? '' : 's'} in ${opts.barangay} that day`);
    }
    if (dueDate) {
      const gap = Math.abs((Date.parse(d) - Date.parse(dueDate)) / 86400_000);
      if (gap <= 3) {
        score += 25 - gap * 5;
        reasons.push(
          `The next ${SERVICE_TYPE_LABELS[opts.serviceType as ServiceType]?.toLowerCase() ?? 'dose'} is due ${fmtDate(dueDate)}`,
        );
      } else if (d < dueDate) score -= 10;
    }
    const busy = [
      acts.length ? `${acts.length} activit${acts.length === 1 ? 'y' : 'ies'}` : '',
      reqs.length ? `${reqs.length} visit${reqs.length === 1 ? '' : 's'}` : '',
      dueFarms ? `${dueFarms} farm${dueFarms === 1 ? '' : 's'} with doses due` : '',
    ].filter(Boolean);
    if (busy.length) reasons.push(`On the calendar: ${busy.join(', ')}`);
    if (!reasons.length)
      reasons.push(i === 0 ? 'Earliest working day' : `${dayName(d)}: nothing scheduled yet`);
    reasons.push(`${capacity - load} of ${capacity} visit slots free`);
    out.push({ date: d, reasons, load, capacity, score });
  }
  const suggestions = out
    .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
    .slice(0, 3)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ score: _s, ...x }) => x);
  return { suggestions, dueDate, capacity, staff };
}

async function suggestFor(req: Request, farmId: number) {
  const farm = await prisma.farm.findUnique({ where: { id: farmId } });
  if (!farm) throw notFound('Farm');
  return suggestDates({
    barangay: farm.barangay,
    farmId: farm.id,
    serviceType: qstr(req.query.serviceType),
    species: qstr(req.query.species),
    from: qstr(req.query.from),
  });
}

/** Staff: suggested dates for a farm (e.g. when scheduling an owner's request). */
serveRouter.get(
  '/suggest',
  ah(async (req, res) => {
    const farmId = Number(req.query.farmId);
    if (!farmId) throw badRequest('Choose the farm');
    res.json(await suggestFor(req, farmId));
  }),
);

/** The same suggestions for the owner app (only the owner's own farms). */
export async function ownerSuggest(req: Request, ownerId: number) {
  const farmId = Number(req.query.farmId);
  const farm = farmId ? await prisma.farm.findFirst({ where: { id: farmId, ownerId } }) : null;
  if (!farm) throw notFound('Farm');
  return suggestFor(req, farm.id);
}
