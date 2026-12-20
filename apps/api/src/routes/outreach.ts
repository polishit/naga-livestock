import { getSettings } from '../services/settings';
import { Router } from 'express';
import {
  ACTIVITY_STATUS_LABELS,
  BARANGAY_CENTERS,
  activitySchema,
  activityStatusSchema,
  announcementSchema,
  fmtDate,
  formatDistance,
  isoDate,
  signupStatusSchema,
  walkinSchema,
  withdrawSchema,
  zoneCreateSchema,
  zoneLiftSchema,
  zoneUpdateSchema,
  type Barangay,
  ACTIVITY_KIND_LABELS,
  type ActivityKind,
} from '@livestock/shared';
import { requireReviewer } from '../auth/auth';
import { useForService } from '../services/supplies';
import { prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { dateOnly, ymd } from '../lib/dates';
import { ah, badRequest, idParam, notFound, parse } from '../lib/http';
import { keysOf, requireGeoPhoto } from '../services/geoPhotos';
import { zoneProgress } from '../services/outbreak';
import { farmsInCircle, notifyOwners, notifyZone, ownersInBarangay, zoneFarms } from '../services/ownerSide';

/* =====================================================================================
 * Monitoring zones: an epicenter with a radius around a confirmed case.
 * ===================================================================================== */

export const zonesRouter = Router();

async function zoneView(
  z: Awaited<ReturnType<typeof prisma.monitoringZone.findFirstOrThrow>>,
  withFarms = false,
) {
  const farms = await zoneFarms(z);
  const c = z.caseId
    ? await prisma.diseaseCase.findUnique({
        where: { id: z.caseId },
        select: { id: true, code: true, farmId: true },
      })
    : null;
  const inside = farms.filter((f) => f.id !== c?.farmId);
  const sent = await prisma.notification.count({ where: { refKey: { startsWith: `zone-${z.id}-farm-` } } });
  const read = await prisma.notification.count({
    where: { refKey: { startsWith: `zone-${z.id}-farm-` }, readAt: { not: null } },
  });
  let rows: unknown[] | undefined;
  if (withFarms) {
    const owners = await prisma.owner.findMany({
      where: { id: { in: inside.map((f) => f.ownerId) } },
      select: { id: true, fullName: true, contact: true, account: { select: { id: true } } },
    });
    const notes = await prisma.notification.findMany({
      where: { refKey: { in: inside.map((f) => `zone-${z.id}-farm-${f.id}`) } },
      select: { refKey: true, createdAt: true, readAt: true },
    });
    rows = inside.map((f) => {
      const o = owners.find((x) => x.id === f.ownerId);
      const n = notes.find((x) => x.refKey === `zone-${z.id}-farm-${f.id}`);
      return {
        farmId: f.id,
        code: f.code,
        name: f.name,
        barangay: f.barangay,
        distance: f.distance,
        owner: o?.fullName ?? '',
        contact: o?.contact ?? null,
        // No login: the owner must be told by phone or in person.
        hasApp: !!o?.account,
        notifiedAt: n?.createdAt ?? null,
        readAt: n?.readAt ?? null,
      };
    });
  }
  // Follow-up: farms to visit, clear and sick, and when the zone can be lifted.
  const p = z.status === 'ACTIVE' ? await zoneProgress(z) : null;
  return {
    ...z,
    caseCode: c?.code ?? null,
    farms: inside.length,
    notified: sent,
    read,
    rows,
    progress: p
      ? {
          ...p.totals,
          visitBy: p.visitBy,
          liftDays: p.liftDays,
          readyOn: p.readyOn,
          ready: p.ready,
          daysLeft: p.daysLeft,
        }
      : null,
  };
}

zonesRouter.get(
  '/',
  ah(async (_req, res) => {
    const zones = await prisma.monitoringZone.findMany({ orderBy: [{ status: 'asc' }, { id: 'desc' }] });
    res.json(await Promise.all(zones.map((z) => zoneView(z))));
  }),
);

zonesRouter.get(
  '/:id',
  ah(async (req, res) => {
    const z = await prisma.monitoringZone.findUnique({ where: { id: idParam(req) } });
    if (!z) throw notFound('Monitoring zone');
    res.json(await zoneView(z, true));
  }),
);

/** Set an epicenter for a confirmed case. Owners of the farms inside are notified at once. */
zonesRouter.post(
  '/',
  requireReviewer,
  ah(async (req, res) => {
    const d = parse(zoneCreateSchema, req.body);
    const c = await prisma.diseaseCase.findUnique({ where: { id: d.caseId } });
    if (!c || c.voidedAt) throw notFound('Disease case');
    if (c.status !== 'POSITIVE')
      throw badRequest('A monitoring zone is set only for a confirmed (positive) case.');
    if (c.closedAt) throw badRequest('This case is closed.');
    if (c.lat == null || c.lng == null)
      throw badRequest('This case has no map location yet. Pin its farm on the map first.');
    const existing = await prisma.monitoringZone.findFirst({ where: { caseId: c.id, status: 'ACTIVE' } });
    if (existing)
      throw badRequest(
        `${c.code} already has an active monitoring zone (${existing.code}). Change its radius instead.`,
      );
    const by = req.user!.name;
    const zone = await prisma.$transaction(async (tx) => {
      const created = await tx.monitoringZone.create({
        data: {
          code: tempCode(),
          caseId: c.id,
          disease: c.disease,
          barangay: c.barangay,
          lat: c.lat!,
          lng: c.lng!,
          radiusM: d.radiusM,
          guidance: d.guidance ?? null,
          createdBy: by,
        },
      });
      const z = await tx.monitoringZone.update({
        where: { id: created.id },
        data: { code: displayCode('ZONE', created.id) },
      });
      await logActivity(
        'case',
        c.id,
        'zone',
        `Monitoring zone ${z.code} set around ${c.code}: ${formatDistance(z.radiusM)}`,
        by,
        tx,
      );
      return z;
    });
    const sent = await notifyZone(zone);
    res.status(201).json({ ...zone, ...sent });
  }),
);

/** Change the radius or the guidance. Farms newly inside a wider radius are notified. */
zonesRouter.patch(
  '/:id',
  requireReviewer,
  ah(async (req, res) => {
    const d = parse(zoneUpdateSchema, req.body);
    const before = await prisma.monitoringZone.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Monitoring zone');
    if (before.status !== 'ACTIVE') throw badRequest('This zone was lifted and can no longer be changed.');
    const z = await prisma.monitoringZone.update({
      where: { id: before.id },
      data: { radiusM: d.radiusM, guidance: d.guidance ?? null },
    });
    if (before.radiusM !== z.radiusM && z.caseId)
      await logActivity(
        'case',
        z.caseId,
        'zone',
        `Monitoring zone ${z.code} radius changed: ${formatDistance(before.radiusM)} → ${formatDistance(z.radiusM)}`,
        req.user!.name,
      );
    // Already-notified farms are skipped (one alert per farm per zone).
    const sent = z.radiusM > before.radiusM ? await notifyZone(z) : { farms: 0, sent: 0 };
    res.json({ ...z, newlyNotified: sent.sent });
  }),
);

zonesRouter.post(
  '/:id/lift',
  requireReviewer,
  ah(async (req, res) => {
    const { reason } = parse(zoneLiftSchema, req.body);
    const before = await prisma.monitoringZone.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Monitoring zone');
    if (before.status !== 'ACTIVE') throw badRequest('This zone is already lifted.');
    const by = req.user!.name;
    const z = await prisma.monitoringZone.update({
      where: { id: before.id },
      data: { status: 'LIFTED', liftedBy: by, liftedAt: new Date(), liftReason: reason },
    });
    if (z.caseId)
      await logActivity('case', z.caseId, 'zone', `Monitoring zone ${z.code} lifted: ${reason}`, by);
    const farms = await zoneFarms(z);
    const sent = await notifyOwners(
      farms.map((f) => f.ownerId),
      {
        type: 'ALERT',
        title: `${z.disease} monitoring area lifted`,
        body: `The monitoring area for ${z.disease} around your farm was lifted by the City Veterinary Office. Keep watching your animals and report any that get sick.`,
        link: '/app/alerts',
        refKey: `zone-${z.id}-lifted`,
      },
    );
    res.json({ ...z, notified: sent });
  }),
);

/* =====================================================================================
 * Vaccination activities scheduled per barangay.
 * ===================================================================================== */

export const activitiesRouter = Router();

const when = (a: { date: Date; time: string | null; venue: string | null }) =>
  `${fmtDate(a.date)}${a.time ? `, ${a.time}` : ''}${a.venue ? ` at ${a.venue}` : ''}`;
const audienceOf = (a: { barangay: string; species: string }) =>
  ownersInBarangay(a.barangay === 'ALL' ? null : a.barangay, a.species === 'All' ? null : a.species);

activitiesRouter.get(
  '/',
  ah(async (_req, res) => {
    const rows = await prisma.vaccinationActivity.findMany({
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      include: { signups: { where: { status: { not: 'CANCELLED' } } } },
    });
    res.json(
      rows.map((a) => ({
        ...a,
        date: ymd(a.date),
        kindLabel: ACTIVITY_KIND_LABELS[a.kind as ActivityKind] ?? a.kind,
        statusLabel: ACTIVITY_STATUS_LABELS[a.status as keyof typeof ACTIVITY_STATUS_LABELS] ?? a.status,
        signedUp: a.signups.length,
        heads: a.signups.reduce((x, s) => x + s.heads, 0),
        attended: a.signups.filter((s) => s.status === 'ATTENDED').length,
        signups: undefined,
      })),
    );
  }),
);

/** Who will be told about an activity (for the review step before it is scheduled). */
activitiesRouter.get(
  '/audience',
  ah(async (req, res) => {
    const barangay = typeof req.query.barangay === 'string' ? req.query.barangay : 'ALL';
    const species = typeof req.query.species === 'string' ? req.query.species : 'All';
    const ids = await audienceOf({ barangay, species });
    const withApp = ids.length
      ? await prisma.user.count({ where: { role: 'OWNER', status: 'ACTIVE', ownerId: { in: ids } } })
      : 0;
    res.json({ owners: ids.length, withApp });
  }),
);

activitiesRouter.get(
  '/:id',
  ah(async (req, res) => {
    const a = await prisma.vaccinationActivity.findUnique({
      where: { id: idParam(req) },
      include: { signups: { orderBy: { id: 'asc' } } },
    });
    if (!a) throw notFound('Activity');
    const [farms, owners] = await Promise.all([
      prisma.farm.findMany({
        where: { id: { in: a.signups.map((s) => s.farmId) } },
        select: { id: true, code: true, name: true, barangay: true },
      }),
      prisma.owner.findMany({
        where: { id: { in: a.signups.map((s) => s.ownerId) } },
        select: { id: true, fullName: true, contact: true },
      }),
    ]);
    res.json({
      ...a,
      date: ymd(a.date),
      kindLabel: ACTIVITY_KIND_LABELS[a.kind as ActivityKind] ?? a.kind,
      signups: a.signups.map((s) => ({
        ...s,
        farm: farms.find((f) => f.id === s.farmId),
        owner: owners.find((o) => o.id === s.ownerId),
      })),
    });
  }),
);

activitiesRouter.post(
  '/',
  ah(async (req, res) => {
    const d = parse(activitySchema, req.body);
    if (d.date < isoDate())
      throw badRequest('Validation failed', { fieldErrors: { date: ['Choose today or a later date'] } });
    const by = req.user!.name;
    const a = await prisma.$transaction(async (tx) => {
      const c = await tx.vaccinationActivity.create({
        data: {
          code: tempCode(),
          kind: d.kind,
          title: d.title,
          vaccine: d.kind === 'CHIPPING' ? null : (d.vaccine ?? null),
          species: d.species,
          barangay: d.barangay,
          date: dateOnly(d.date)!,
          time: d.time ?? null,
          venue: d.venue ?? null,
          notes: d.notes ?? null,
          createdBy: by,
        },
      });
      return tx.vaccinationActivity.update({ where: { id: c.id }, data: { code: displayCode('ACT', c.id) } });
    });
    await logActivity(
      'activity',
      a.id,
      'scheduled',
      `${a.code}: ${a.title} scheduled for ${when(a)} (${a.barangay === 'ALL' ? 'all barangays' : a.barangay})`,
      by,
    );
    const notified = await notifyOwners(await audienceOf(a), {
      type: 'VACCINATION',
      title: `${a.title}: ${fmtDate(a.date)}`,
      body: `The City Veterinary Office scheduled ${a.title}${a.vaccine ? ` (${a.vaccine})` : ''} for ${a.species === 'All' ? 'livestock' : a.species} on ${when(a)}. Open Services to sign up your animals.${a.notes ? `\n\n${a.notes}` : ''}`,
      link: '/app/vaccination',
      refKey: `act-${a.id}`,
    });
    res.status(201).json({ ...a, notified });
  }),
);

/** Change the details. A new date, time or venue is sent to the owners already told. */
activitiesRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const d = parse(activitySchema, req.body);
    const before = await prisma.vaccinationActivity.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Activity');
    if (['COMPLETED', 'CANCELLED'].includes(before.status))
      throw badRequest('This activity is finished and can no longer be changed.');
    const a = await prisma.vaccinationActivity.update({
      where: { id: before.id },
      data: {
        kind: d.kind,
        title: d.title,
        vaccine: d.kind === 'CHIPPING' ? null : (d.vaccine ?? null),
        species: d.species,
        barangay: d.barangay,
        date: dateOnly(d.date)!,
        time: d.time ?? null,
        venue: d.venue ?? null,
        notes: d.notes ?? null,
      },
    });
    let notified = 0;
    if (when(before) !== when(a)) {
      await logActivity(
        'activity',
        a.id,
        'rescheduled',
        `${a.code} moved: ${when(before)} → ${when(a)}`,
        req.user!.name,
      );
      notified = await notifyOwners(await audienceOf(a), {
        type: 'VACCINATION',
        title: `Changed: ${a.title}`,
        body: `${a.title} was moved. New schedule: ${when(a)} (it was ${when(before)}).`,
        link: '/app/vaccination',
      });
    }
    res.json({ ...a, notified });
  }),
);

/** Scheduled → Ongoing → Completed, or Cancelled with a reason (owners are told). */
activitiesRouter.post(
  '/:id/status',
  ah(async (req, res) => {
    const d = parse(activityStatusSchema, req.body);
    const before = await prisma.vaccinationActivity.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Activity');
    const allowed: Record<string, string[]> = {
      SCHEDULED: ['ONGOING', 'COMPLETED', 'CANCELLED'],
      ONGOING: ['COMPLETED', 'CANCELLED'],
      COMPLETED: [],
      CANCELLED: [],
    };
    if (!allowed[before.status]?.includes(d.status))
      throw badRequest(
        `An activity that is ${ACTIVITY_STATUS_LABELS[before.status as keyof typeof ACTIVITY_STATUS_LABELS]} cannot be set to ${ACTIVITY_STATUS_LABELS[d.status]}.`,
      );
    // An activity cannot start or finish before its day.
    if ((d.status === 'ONGOING' || d.status === 'COMPLETED') && ymd(before.date)! > isoDate())
      throw badRequest(
        `This activity is set for ${fmtDate(ymd(before.date))}. It can be started or marked completed from that day. To hold it earlier, use Edit or Reschedule first.`,
      );
    // A finished activity needs a geotag photo (proof it was held) when the office requires it.
    const photos = [...keysOf(before.photoKeys), ...(d.photoKeys ?? [])];
    if (d.status === 'COMPLETED') await requireGeoPhoto(photos, 'the finished activity');
    const a = await prisma.vaccinationActivity.update({
      where: { id: before.id },
      data: {
        status: d.status,
        cancelReason: d.status === 'CANCELLED' ? d.reason! : null,
        ...(d.photoKeys?.length ? { photoKeys: photos } : {}),
      },
    });
    await logActivity(
      'activity',
      a.id,
      d.status.toLowerCase(),
      `${a.code} ${ACTIVITY_STATUS_LABELS[d.status]}${d.reason ? `: ${d.reason}` : ''}`,
      req.user!.name,
    );
    if (d.status === 'CANCELLED')
      await notifyOwners(await audienceOf(a), {
        type: 'VACCINATION',
        title: `Cancelled: ${a.title}`,
        body: `${a.title} on ${when(a)} was cancelled: ${d.reason}`,
        link: '/app/vaccination',
        refKey: `act-${a.id}-cancelled`,
      });
    // Those who signed up but were not marked as attended are recorded as "did not attend".
    if (d.status === 'COMPLETED')
      await prisma.activitySignup.updateMany({
        where: { activityId: a.id, status: 'SIGNED_UP' },
        data: { status: 'NO_SHOW' },
      });
    res.json(a);
  }),
);

/** Mark a sign-up attended: the vaccination goes on the farm's official record. */
activitiesRouter.post(
  '/signups/:id/status',
  ah(async (req, res) => {
    const d = parse(signupStatusSchema, req.body);
    const s = await prisma.activitySignup.findUnique({
      where: { id: idParam(req) },
      include: { activity: true },
    });
    if (!s) throw notFound('Sign-up');
    if (s.status === 'ATTENDED')
      throw badRequest('Already marked as attended. Void the vaccination record to undo it.');
    if (s.activity.status === 'CANCELLED') throw badRequest('This activity was cancelled.');
    const by = req.user!.name;
    if (d.status !== 'ATTENDED') {
      await prisma.activitySignup.update({ where: { id: s.id }, data: { status: d.status } });
      return res.json({ ok: true });
    }
    res.json({ ok: true, ...(await attend(s, by)) });
  }),
);

type SignupWithActivity = NonNullable<
  Awaited<
    ReturnType<
      typeof prisma.activitySignup.findUnique<{ where: { id: number }; include: { activity: true } }>
    >
  >
>;

/** Marks a sign-up attended: the service goes on the farm's record and the supplies are used. */
async function attend(s: SignupWithActivity, by: string): Promise<{ chipping?: boolean }> {
  if (ymd(s.activity.date)! > isoDate())
    throw badRequest('Attendance can be marked on or after the activity date.');
  const group = await prisma.populationGroup.findFirst({
    where: { farmId: s.farmId, species: s.species, archived: false },
    orderBy: { count: 'desc' },
  });
  if (!group || group.count < 1) throw badRequest(`The farm has no ${s.species} on record.`);
  // A chipping drive puts a chip on each animal (with Scan & Serve or the animal's page), so
  // attendance itself adds no service record.
  if (s.activity.kind === 'CHIPPING') {
    await prisma.activitySignup.update({ where: { id: s.id }, data: { status: 'ATTENDED' } });
    await logActivity('farm', s.farmId, 'chipping', `Attended ${s.activity.code}: ${s.activity.title}`, by);
    return { chipping: true };
  }
  const serviceType =
    s.activity.kind === 'DEWORMING' ? 'DEWORMING' : s.activity.kind === 'OTHER' ? 'OTHER' : 'VACCINATION';
  await prisma.$transaction(async (tx) => {
    const c = await tx.vaccination.create({
      data: {
        code: tempCode(),
        farmId: s.farmId,
        target: 'GROUP',
        groupId: group.id,
        species: s.species,
        count: Math.min(s.heads, group.count),
        serviceType,
        serviceOther: serviceType === 'OTHER' ? s.activity.title.slice(0, 120) : null,
        vaccine: s.activity.vaccine,
        date: s.activity.date,
        administeredBy: by,
        remarks: `${s.activity.code}: ${s.activity.title}`,
      },
    });
    const v = await tx.vaccination.update({
      where: { id: c.id },
      data: { code: displayCode(serviceType === 'VACCINATION' ? 'VAC' : 'SRV', c.id) },
    });
    await tx.activitySignup.update({
      where: { id: s.id },
      data: { status: 'ATTENDED', vaccinationId: v.id },
    });
    await useForService(tx, v, by, s.activity.id);
    await logActivity(
      'farm',
      s.farmId,
      'vaccination',
      `${v.code}: ${s.activity.vaccine ?? 'vaccination'} for ${v.count} ${s.species} at ${s.activity.code}`,
      by,
      tx,
    );
  });
  return {};
}

/**
 * A walk-in: an owner who came to the drive without signing up in the app. Added to the list and
 * marked attended at once, so everyone who came is on one list.
 */
activitiesRouter.post(
  '/:id/walkins',
  ah(async (req, res) => {
    const d = parse(walkinSchema, req.body);
    const a = await prisma.vaccinationActivity.findUnique({ where: { id: idParam(req) } });
    if (!a) throw notFound('Activity');
    if (a.status === 'CANCELLED' || a.status === 'COMPLETED')
      throw badRequest(`This activity is ${a.status === 'CANCELLED' ? 'cancelled' : 'already completed'}.`);
    if (ymd(a.date)! > isoDate()) throw badRequest('Walk-ins can be added on the day of the activity.');
    const farm = await prisma.farm.findFirst({ where: { id: d.farmId, archived: false } });
    if (!farm) throw notFound('Farm');
    if (a.species !== 'All' && a.species !== d.species)
      throw badRequest('Validation failed', {
        fieldErrors: { species: [`This activity is for ${a.species}.`] },
      });
    const head = await prisma.populationGroup.aggregate({
      where: { farmId: farm.id, species: d.species, archived: false },
      _sum: { count: true },
    });
    const has = head._sum.count ?? 0;
    if (d.heads > has)
      throw badRequest('Validation failed', {
        fieldErrors: {
          heads: [
            has
              ? `${farm.name} has only ${has} ${d.species} on record. Update its head count first.`
              : `${farm.name} has no ${d.species} on record. Update its head count first.`,
          ],
        },
      });
    const existing = await prisma.activitySignup.findUnique({
      where: { activityId_farmId_species: { activityId: a.id, farmId: farm.id, species: d.species } },
    });
    if (existing?.status === 'ATTENDED')
      throw badRequest('This farm is already marked attended for this activity.');
    const s = await prisma.activitySignup.upsert({
      where: { activityId_farmId_species: { activityId: a.id, farmId: farm.id, species: d.species } },
      create: {
        activityId: a.id,
        ownerId: farm.ownerId,
        farmId: farm.id,
        species: d.species,
        heads: d.heads,
      },
      update: { heads: d.heads, status: 'SIGNED_UP' },
      include: { activity: true },
    });
    const r = await attend(s, req.user!.name);
    res.status(201).json({ ok: true, ...r });
  }),
);

/* =====================================================================================
 * Announcements and advisories.
 * ===================================================================================== */

export const announcementsRouter = Router();

announcementsRouter.get(
  '/',
  ah(async (_req, res) => {
    const rows = await prisma.announcement.findMany({ orderBy: { id: 'desc' } });
    const read = await prisma.notification.groupBy({
      by: ['refKey'],
      where: { refKey: { in: rows.map((a) => `ann-${a.id}`) }, readAt: { not: null } },
      _count: true,
    });
    res.json(
      rows.map((a) => ({
        ...a,
        eventDate: ymd(a.eventDate),
        validUntil: ymd(a.validUntil),
        species: (a.species as string[] | null) ?? [],
        read: read.find((r) => r.refKey === `ann-${a.id}`)?._count ?? 0,
      })),
    );
  }),
);

announcementsRouter.post(
  '/',
  requireReviewer,
  ah(async (req, res) => {
    const d = parse(announcementSchema, req.body);
    let owners: number[];
    if (d.audience === 'ZONE') {
      const z = await prisma.monitoringZone.findUnique({ where: { id: d.zoneId! } });
      if (!z || z.status !== 'ACTIVE')
        throw badRequest('Validation failed', {
          fieldErrors: { zoneId: ['Select an active monitoring zone'] },
        });
      owners = (await farmsInCircle(z.lat, z.lng, z.radiusM)).map((f) => f.ownerId);
    } else owners = await ownersInBarangay(d.audience === 'BARANGAY' ? d.barangay! : null);
    const by = req.user!.name;
    const a = await prisma.$transaction(async (tx) => {
      const c = await tx.announcement.create({
        data: {
          code: tempCode(),
          title: d.title,
          body: d.body,
          category: d.category,
          eventDate: dateOnly(d.eventDate) ?? null,
          eventTime: d.eventTime ?? null,
          venue: d.venue ?? null,
          species: d.species.length ? d.species : undefined,
          requirements: d.requirements ?? null,
          contactPerson: d.contactPerson ?? null,
          contactNumber: d.contactNumber ?? null,
          validUntil: dateOnly(d.validUntil) ?? null,
          audience: d.audience,
          barangay: d.audience === 'BARANGAY' ? d.barangay! : null,
          zoneId: d.audience === 'ZONE' ? d.zoneId! : null,
          publishedBy: by,
        },
      });
      return tx.announcement.update({ where: { id: c.id }, data: { code: displayCode('ANN', c.id) } });
    });
    const when = [a.eventDate && fmtDate(ymd(a.eventDate)), a.eventTime, a.venue].filter(Boolean).join(' · ');
    const recipients = await notifyOwners(owners, {
      type: 'ANNOUNCEMENT',
      title: a.title,
      body: when ? `${when}\n${a.body}` : a.body,
      link: '/app/alerts?tab=announcements',
      refKey: `ann-${a.id}`,
    });
    const out = await prisma.announcement.update({ where: { id: a.id }, data: { recipients } });
    await logActivity(
      'announcement',
      a.id,
      'published',
      `${a.code} published: ${a.title} (${recipients} owner(s) notified)`,
      by,
    );
    res.status(201).json(out);
  }),
);

/** A wrong announcement is withdrawn (kept on record, hidden from owners). Publish a new one to correct it. */
announcementsRouter.post(
  '/:id/withdraw',
  requireReviewer,
  ah(async (req, res) => {
    const { reason } = parse(withdrawSchema, req.body);
    const before = await prisma.announcement.findUnique({ where: { id: idParam(req) } });
    if (!before) throw notFound('Announcement');
    if (before.status !== 'PUBLISHED') throw badRequest('This announcement is already withdrawn.');
    const by = req.user!.name;
    const a = await prisma.announcement.update({
      where: { id: before.id },
      data: { status: 'WITHDRAWN', withdrawnBy: by, withdrawnAt: new Date(), withdrawReason: reason },
    });
    await logActivity('announcement', a.id, 'withdrawn', `${a.code} withdrawn: ${reason}`, by);
    res.json(a);
  }),
);

/* =====================================================================================
 * Public information: no sign-in, no personal data, no exact locations.
 * ===================================================================================== */

export const publicRouter = Router();

/** How to reach the office (shown on Sign In's "Forgot password?"). */
publicRouter.get(
  '/office',
  ah(async (_req, res) => {
    const s = await getSettings();
    res.json({
      name: s.officeName,
      address: s.officeAddress,
      contact: s.officeContact,
      email: s.officeEmail,
    });
  }),
);

publicRouter.get(
  '/overview',
  ah(async (_req, res) => {
    const year = isoDate().slice(0, 4);
    const [groups, farms, cases, zones, vacc, activities, owners, services] = await Promise.all([
      prisma.populationGroup.findMany({
        where: { archived: false, count: { gt: 0 }, farm: { archived: false } },
        select: { species: true, count: true, farm: { select: { barangay: true } } },
      }),
      prisma.farm.groupBy({ by: ['barangay'], where: { archived: false }, _count: true }),
      // Confirmed cases that are still open, by barangay only.
      prisma.diseaseCase.findMany({
        where: { status: 'POSITIVE', closedAt: null, voidedAt: null },
        select: {
          id: true,
          code: true,
          barangay: true,
          disease: true,
          species: true,
          lat: true,
          lng: true,
          reportedAt: true,
        },
      }),
      prisma.monitoringZone.findMany({
        where: { status: 'ACTIVE' },
        select: {
          code: true,
          caseId: true,
          barangay: true,
          disease: true,
          radiusM: true,
          lat: true,
          lng: true,
          guidance: true,
          createdAt: true,
        },
      }),
      prisma.vaccination.aggregate({
        where: { serviceType: 'VACCINATION', voidedAt: null, date: { gte: dateOnly(`${year}-01-01`) } },
        _sum: { count: true },
        _count: true,
      }),
      prisma.vaccinationActivity.findMany({
        where: { status: { in: ['SCHEDULED', 'ONGOING'] }, date: { gte: dateOnly(isoDate()) } },
        orderBy: { date: 'asc' },
        take: 10,
        select: { title: true, barangay: true, species: true, date: true, time: true, venue: true },
      }),
      // For the landing page: owners the office has verified, and every service recorded.
      prisma.owner.count({ where: { status: 'ACTIVE' } }),
      prisma.vaccination.count({ where: { voidedAt: null } }),
    ]);
    const bySpecies = new Map<string, number>();
    const byBarangay = new Map<string, number>();
    for (const g of groups) {
      bySpecies.set(g.species, (bySpecies.get(g.species) ?? 0) + g.count);
      byBarangay.set(g.farm.barangay, (byBarangay.get(g.farm.barangay) ?? 0) + g.count);
    }
    const names = [...new Set([...farms.map((f) => f.barangay), ...cases.map((c) => c.barangay)])].sort();
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      updatedAt: new Date(),
      totals: {
        livestock: groups.reduce((a, g) => a + g.count, 0),
        farms: farms.reduce((a, f) => a + f._count, 0),
        confirmedOpen: cases.length,
        activeZones: zones.length,
        vaccinatedThisYear: vacc._sum.count ?? 0,
        owners,
        services,
      },
      species: [...bySpecies.entries()]
        .map(([species, count]) => ({ species, count }))
        .sort((a, b) => b.count - a.count),
      // One point per barangay (its centre), never a farm's location.
      barangays: names.map((b) => ({
        barangay: b,
        center: BARANGAY_CENTERS[b as Barangay] ?? null,
        farms: farms.find((f) => f.barangay === b)?._count ?? 0,
        livestock: byBarangay.get(b) ?? 0,
        confirmedOpen: cases.filter((c) => c.barangay === b).length,
        diseases: [...new Set(cases.filter((c) => c.barangay === b).map((c) => c.disease))],
        monitoring: zones.some((z) => z.barangay === b),
      })),
      activities: activities.map((a) => ({ ...a, date: ymd(a.date) })),
      // Where confirmed cases are, so residents know which area to avoid. The owner and the farm
      // are never named: only the disease, the barangay and the point.
      cases: cases
        .filter((c) => c.lat != null && c.lng != null)
        .map((c) => ({
          code: c.code,
          disease: c.disease,
          species: c.species,
          barangay: c.barangay,
          lat: c.lat,
          lng: c.lng,
          reportedAt: ymd(c.reportedAt),
        })),
      zones: zones.map((z) => ({
        code: z.code,
        disease: z.disease,
        barangay: z.barangay,
        lat: z.lat,
        lng: z.lng,
        radiusM: z.radiusM,
        guidance: z.guidance,
        since: ymd(z.createdAt),
        // The animal of the case the zone is around (for the map's animal filter).
        species: cases.find((c) => c.id === z.caseId)?.species ?? null,
      })),
    });
  }),
);
