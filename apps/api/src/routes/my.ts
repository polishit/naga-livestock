import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  CASE_STAGE_LABELS,
  type AnnouncementCategory,
  POP_REASON_LABELS,
  OWNER_CAN_CHANGE,
  requestCancelSchema,
  requestRescheduleSchema,
  type ServiceRequestStatus,
  SPECIES,
  animalClaimSchema,
  isQrTagCode,
  SERVICE_TYPE_LABELS,
  diseaseReportSchema,
  atRiskSpecies,
  distanceMeters,
  farmRegistrationSchema,
  fmtDate,
  insideNaga,
  nearestBarangay,
  isoDate,
  isoMonth,
  notifPrefsSchema,
  ownerMessageSchema,
  ownerProfileSchema,
  ownerVerificationSchema,
  ownerVaccinationSchema,
  monthlyCountSchema,
  zoneCheckSchema,
  populationRequestSchema,
  reportReplySchema,
  roundDistance,
  serviceRequestSchema,
  signupSchema,
  type CaseStage,
  type PopReason,
  fmtChip,
  missingReportSchema,
} from '@livestock/shared';
import { audit, prisma } from '../db';
import { ownerSuggest } from './serve';
import { createMissing, serializeMissing } from './missing';
import { scanLookupAll } from './chips';
import { serializeClaim } from './tags';
import { checkOffering, offeringsFor } from './offerings';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { dateOnly, ymd } from '../lib/dates';
import { HttpError, ah, badRequest, idParam, notFound, parse } from '../lib/http';
import {
  applyPopulationRequest,
  flagReason,
  notifyOwner,
  requestedDelta,
  stageOfCase,
  casesWithActiveZone,
} from '../services/ownerSide';
import { ownerThread } from '../services/messages';
import { getSettings } from '../services/settings';
import { filesRouter, reverseGeocode, uploadsRouter } from './misc';

/**
 * The owner app API. Every route works only for a signed-in livestock owner and only ever reads or
 * changes that owner's own records: each query is filtered by the owner id taken from the login,
 * never from the request.
 */
export const myRouter = Router();

export function ownerOnly(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Not authenticated'));
  if (req.user.role !== 'OWNER' || !req.user.ownerId)
    return next(new HttpError(403, 'This is for livestock owners'));
  next();
}
myRouter.use(ownerOnly);

/**
 * What an owner may do depends on the review of their registration:
 *  - Verified (ACTIVE): everything.
 *  - Pending or returned: complete the profile, send the ID, register farms, read advisories and
 *    alerts. Head counts, reports, sign-ups and requests need a verified owner and farm.
 *  - Not accepted (INACTIVE) or archived: only the home screen (the reason and the office contact)
 *    and their notifications.
 */
const PENDING_OK: [string, RegExp][] = [
  ['GET', /^\//],
  ['PATCH', /^\/profile$/],
  ['POST', /^\/verification$/],
  ['POST', /^\/farms$/],
  ['PATCH', /^\/registrations\/\d+$/],
  ['POST', /^\/uploads\/?$/],
  ['POST', /^\/notifications\/read$/],
  ['POST', /^\/messages$/],
  ['PUT', /^\/settings$/],
];
const CLOSED_OK: [string, RegExp][] = [
  ['GET', /^\/(home|notifications|files\/.*)$/],
  ['POST', /^\/notifications\/read$/],
];
myRouter.use(
  ah(async (req, _res, next) => {
    const o = await prisma.owner.findUnique({ where: { id: req.user!.ownerId! }, select: { status: true } });
    const status = o?.status ?? 'INACTIVE';
    if (status === 'ACTIVE') return next();
    const allowed = status === 'PENDING' ? PENDING_OK : CLOSED_OK;
    if (allowed.some(([m, re]) => m === req.method && re.test(req.path))) return next();
    throw new HttpError(
      403,
      status === 'PENDING'
        ? 'Your registration is still being verified by the City Veterinary Office. You can do this once you are verified.'
        : 'Your registration is not active. Contact the City Veterinary Office.',
    );
  }),
);

myRouter.use('/uploads', uploadsRouter);
// An ID photo is shown only to the owner it belongs to (and to staff, through /api/files).
myRouter.use(
  '/files',
  ah(async (req, _res, next) => {
    if (!req.path.startsWith('/ids/')) return next();
    const o = await prisma.owner.findUnique({
      where: { id: req.user!.ownerId! },
      select: { idPhotoKeys: true },
    });
    const mine = ((o?.idPhotoKeys as string[] | null) ?? []).includes(req.path.slice(1));
    if (!mine) throw new HttpError(404, 'File not found');
    next();
  }),
  filesRouter,
);

const me = (req: Request) => req.user!.ownerId!;
const fileUrls = (keys: unknown) =>
  ((keys as string[] | null) ?? []).map((k) => ({ key: k, url: `/api/my/files/${k}` }));

/** One of the owner's own farms (404 for anyone else's, so nothing is revealed). */
async function myFarm(req: Request, farmId: number) {
  const farm = await prisma.farm.findFirst({ where: { id: farmId, ownerId: me(req) } });
  if (!farm) throw notFound('Farm');
  return farm;
}

/** Monitoring zones that are active and contain one of the owner's farms. */
async function myAlerts(ownerId: number) {
  const [zones, farms] = await Promise.all([
    prisma.monitoringZone.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' } }),
    prisma.farm.findMany({
      where: { ownerId, archived: false, lat: { not: null }, lng: { not: null } },
      select: { id: true, name: true, lat: true, lng: true },
    }),
  ]);
  // Ground zero is not "near" itself: its owner follows the case instead.
  const epicenters = new Map(
    (
      await prisma.diseaseCase.findMany({
        where: { id: { in: zones.map((z) => z.caseId).filter((x): x is number => !!x) } },
        select: { id: true, farmId: true },
      })
    ).map((c) => [c.id, c.farmId]),
  );
  const checks = await prisma.zoneCheck.findMany({
    where: { ownerId, zoneId: { in: zones.map((z) => z.id) } },
    orderBy: { createdAt: 'desc' },
    select: { zoneId: true, farmId: true, status: true, createdAt: true },
  });
  const out = [];
  for (const z of zones)
    for (const f of farms) {
      if (z.caseId && epicenters.get(z.caseId) === f.id) continue;
      const last = checks.find((c) => c.zoneId === z.id && c.farmId === f.id);
      const d = roundDistance(distanceMeters(z.lat, z.lng, f.lat!, f.lng!));
      if (d <= z.radiusM)
        out.push({
          zoneId: z.id,
          code: z.code,
          disease: z.disease,
          // The barangay only: the reporting farm is never named.
          barangay: z.barangay,
          radiusM: z.radiusM,
          guidance: z.guidance,
          since: z.createdAt,
          farmId: f.id,
          farmName: f.name,
          distance: d,
          /** The owner's latest answer to "How are your animals?" */
          lastCheck: last ? { status: last.status, at: last.createdAt } : null,
        });
    }
  return out;
}

/** The day before a vaccination activity the owner signed up for, remind them (once). */
/** A farm's monthly head count is due when any of its livestock was not counted this month. */
const countDue = (groups: { count: number; lastVerified: string | null }[], month = isoMonth()) =>
  groups.some((g) => g.count > 0 && (!g.lastVerified || g.lastVerified < month));

async function sendReminders(ownerId: number) {
  // Once a month: remind the owner to send the head count of each farm not counted yet.
  const month = isoMonth();
  const farms = await prisma.farm.findMany({
    where: { ownerId, archived: false, owner: { status: 'ACTIVE' } },
    include: { groups: { where: { archived: false } } },
  });
  for (const f of farms.filter((x) => countDue(x.groups, month)))
    await notifyOwner(ownerId, {
      type: 'POPULATION',
      title: `Monthly head count: ${f.name}`,
      body: `Please send this month's head count for ${f.name}. It takes a minute: enter how many head of each kind of livestock you have today.`,
      link: `/app/farms/${f.id}/monthly`,
      refKey: `count-${f.id}-${month}`,
    });
  const tomorrow = isoDate(new Date(Date.now() + 86_400_000));
  const signups = await prisma.activitySignup.findMany({
    where: {
      ownerId,
      status: 'SIGNED_UP',
      activity: { status: 'SCHEDULED', date: dateOnly(tomorrow) },
    },
    include: { activity: true },
  });
  for (const s of signups)
    await notifyOwner(ownerId, {
      type: 'VACCINATION',
      title: `Reminder: ${s.activity.title} is tomorrow`,
      body: `${s.activity.title} is tomorrow, ${fmtDate(s.activity.date)}${s.activity.time ? `, ${s.activity.time}` : ''}${s.activity.venue ? ` at ${s.activity.venue}` : ''}. You signed up ${s.heads} ${s.species}.`,
      link: '/app/vaccination',
      refKey: `remind-${s.id}-${tomorrow}`,
    });
}

/**
 * New in Messages: office replies not read yet. Updates on the owner's reports and requests are not
 * shown in Messages (they are in the notification bell), so they are not counted here.
 */
async function unreadCount(_userId: number, ownerId: number) {
  return prisma.ownerMessage.count({ where: { ownerId, fromOwner: false, readAt: null } });
}

/* ---------------- home ---------------- */

/** One thing the owner needs to do, in plain words, with where to do it. */
interface OwnerTodo {
  key: string;
  kind: 'reply' | 'visit' | 'activity' | 'confirm' | 'fix';
  title: string;
  sub: string;
  to: string;
  /** Today or overdue */
  now?: boolean;
}

/**
 * "What You Need to Do" on the owner's Home: answer the office, the visits and drives coming up and
 * what to prepare, services to confirm, and registrations to correct. Soonest first.
 */
async function ownerTodo(ownerId: number): Promise<OwnerTodo[]> {
  const today = isoDate();
  const week = isoDate(new Date(Date.now() + 7 * 86_400_000));
  const twoWeeks = isoDate(new Date(Date.now() + 14 * 86_400_000));
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const [asked, returned, visits, toConfirm, signups] = await Promise.all([
    prisma.diseaseReport.findMany({
      where: { ownerId, status: 'INFO_REQUESTED' },
      select: { id: true, code: true, species: true },
    }),
    prisma.farmRegistration.findMany({
      where: { ownerId, status: 'RETURNED' },
      select: { id: true, name: true, returnReason: true },
    }),
    prisma.serviceRequest.findMany({
      where: {
        ownerId,
        status: { in: ['SCHEDULED', 'ONGOING'] },
        scheduledDate: { gte: dateOnly(today), lte: dateOnly(week) },
      },
      orderBy: { scheduledDate: 'asc' },
    }),
    prisma.serviceRequest.findMany({
      where: {
        ownerId,
        ownerConfirmedAt: null,
        OR: [
          { status: 'DONE', completedAt: { gte: monthAgo } },
          { status: { in: ['SCHEDULED', 'ONGOING'] }, scheduledDate: { lte: dateOnly(today) } },
        ],
      },
    }),
    prisma.activitySignup.findMany({
      where: {
        ownerId,
        status: 'SIGNED_UP',
        activity: {
          status: { in: ['SCHEDULED', 'ONGOING'] },
          date: { gte: dateOnly(today), lte: dateOnly(twoWeeks) },
        },
      },
      include: { activity: true },
      orderBy: { activity: { date: 'asc' } },
    }),
  ]);
  const offeringIds = [...visits, ...toConfirm].map((r) => r.offeringId).filter((x): x is number => !!x);
  const farmIds = [...visits, ...signups].map((r) => r.farmId);
  const [offerings, farms] = await Promise.all([
    prisma.serviceOffering.findMany({
      where: { id: { in: offeringIds } },
      select: { id: true, name: true, requirements: true },
    }),
    prisma.farm.findMany({ where: { id: { in: farmIds } }, select: { id: true, name: true } }),
  ]);
  const name = (r: { offeringId: number | null; serviceType: string }) =>
    offerings.find((o) => o.id === r.offeringId)?.name ??
    SERVICE_TYPE_LABELS[r.serviceType as keyof typeof SERVICE_TYPE_LABELS] ??
    r.serviceType;
  const farmName = (id: number) => farms.find((f) => f.id === id)?.name ?? 'your farm';
  const when = (d: Date | null, time?: string | null) => {
    const day = ymd(d);
    const label = day === today ? 'Today' : day ? fmtDate(day) : '';
    return `${label}${time ? `, ${time}` : ''}`;
  };
  return [
    ...asked.map((r) => ({
      key: `reply-${r.id}`,
      kind: 'reply' as const,
      title: 'The office asked about your report',
      sub: `${r.code} · ${r.species}. Open it and answer the question.`,
      to: `/app/reports/${r.id}`,
      now: true,
    })),
    ...returned.map((r) => ({
      key: `fix-${r.id}`,
      kind: 'fix' as const,
      title: `Correct your farm registration: ${r.name}`,
      sub: r.returnReason ? `The office says: ${r.returnReason}` : 'Open it to see what to correct.',
      to: `/app/farms/registration/${r.id}`,
      now: true,
    })),
    ...toConfirm.map((r) => ({
      key: `confirm-${r.id}`,
      kind: 'confirm' as const,
      title: `Did you receive the ${name(r)}?`,
      sub: 'Tap "Confirm Service Received" after the team is done.',
      to: '/app/vaccination',
      now: true,
    })),
    ...visits
      .filter((r) => !toConfirm.some((c) => c.id === r.id))
      .map((r) => {
        const prep = offerings.find((o) => o.id === r.offeringId)?.requirements;
        return {
          key: `visit-${r.id}`,
          kind: 'visit' as const,
          title: `${name(r)} visit: ${when(r.scheduledDate, r.scheduledTime)}`,
          sub: `At ${farmName(r.farmId)}.${prep ? ` Please prepare: ${prep}` : ''}`,
          to: '/app/vaccination',
          now: ymd(r.scheduledDate) === today,
        };
      }),
    ...signups.map((s) => ({
      key: `activity-${s.id}`,
      kind: 'activity' as const,
      title: `${s.activity.title}: ${when(s.activity.date, s.activity.time)}`,
      sub: `Bring ${s.heads} ${s.species} from ${farmName(s.farmId)}${s.activity.venue ? ` to ${s.activity.venue}` : ''}. You are on the list.`,
      to: '/app/vaccination',
      now: ymd(s.activity.date) === today,
    })),
  ];
}

myRouter.get(
  '/home',
  ah(async (req, res) => {
    const ownerId = me(req);
    await sendReminders(ownerId).catch(() => undefined);
    const settings = await getSettings();
    const [owner, farms, registrations, unread, alerts, reports, pendingPop, todo, waitingServices] =
      await Promise.all([
        prisma.owner.findUnique({ where: { id: ownerId } }),
        prisma.farm.findMany({
          where: { ownerId },
          orderBy: { id: 'asc' },
          include: { groups: { where: { archived: false }, orderBy: { id: 'asc' } } },
        }),
        prisma.farmRegistration.findMany({
          where: { ownerId, status: { not: 'APPROVED' } },
          orderBy: { id: 'desc' },
        }),
        unreadCount(req.user!.id, ownerId),
        myAlerts(ownerId),
        prisma.diseaseReport.count({ where: { ownerId, status: { in: ['REPORTED', 'INFO_REQUESTED'] } } }),
        prisma.populationRequest.count({ where: { ownerId, status: 'PENDING' } }),
        ownerTodo(ownerId),
        prisma.serviceRequest.count({ where: { ownerId, status: { in: ['REQUESTED', 'APPROVED'] } } }),
      ]);
    if (!owner) throw notFound('Owner');
    res.json({
      owner: {
        id: owner.id,
        code: owner.code,
        fullName: owner.fullName,
        barangay: owner.barangay,
        zone: owner.zone,
        street: owner.street,
        contact: owner.contact,
        email: owner.email,
        rsbsa: owner.rsbsa,
        // PENDING → waiting for the CVO; ACTIVE → verified
        status: owner.status,
        returnReason: owner.returnReason,
        registeredAt: owner.registeredAt,
        submittedAt: owner.submittedAt,
        reviewedAt: owner.reviewedAt,
        idType: owner.idType,
        idNumber: owner.idNumber,
        idPhotos: fileUrls(owner.idPhotoKeys),
      },
      office: { name: settings.officeName, address: settings.officeAddress, contact: settings.officeContact },
      farms: farms.map((f) => ({
        id: f.id,
        code: f.code,
        name: f.name,
        type: f.type,
        barangay: f.barangay,
        address: f.address,
        lat: f.lat,
        lng: f.lng,
        status: f.archived ? 'INACTIVE' : 'VERIFIED',
        livestock: f.groups.filter((g) => g.count > 0).map((g) => ({ species: g.species, count: g.count })),
        total: f.groups.reduce((a, g) => a + g.count, 0),
        countDue: !f.archived && countDue(f.groups),
      })),
      registrations,
      unread,
      alerts,
      openReports: reports,
      pendingPopulation: pendingPop,
      waitingServices,
      todo,
    });
  }),
);

myRouter.patch(
  '/profile',
  ah(async (req, res) => {
    const d = parse(ownerProfileSchema, req.body);
    const before = await prisma.owner.findUnique({ where: { id: me(req) } });
    if (!before) throw notFound('Owner');
    const o = await prisma.owner.update({
      where: { id: before.id },
      data: {
        fullName: d.fullName,
        barangay: d.barangay,
        zone: d.zone ?? null,
        street: d.street ?? null,
        rsbsa: d.rsbsa ?? null,
        email: d.email ?? null,
      },
    });
    if (d.fullName !== req.user!.name)
      await prisma.user.update({ where: { id: req.user!.id }, data: { name: d.fullName } });
    await logActivity(
      'owner',
      o.id,
      'updated',
      `${o.fullName} updated their own details (owner app)`,
      o.fullName,
    );
    res.json({ ok: true });
  }),
);

/**
 * Send the ID for verification, or correct a returned registration and send it back for review.
 * The profile is saved separately; this puts the owner back in the reviewer's queue.
 */
myRouter.post(
  '/verification',
  ah(async (req, res) => {
    const d = parse(ownerVerificationSchema, req.body);
    const o = await prisma.owner.findUnique({ where: { id: me(req) } });
    if (!o) throw notFound('Owner');
    if (o.status !== 'PENDING') throw badRequest('Your registration was already decided.');
    const keys = d.idPhotoKeys;
    if (keys.some((k) => !k.startsWith('ids/')))
      throw badRequest('Validation failed', { fieldErrors: { idPhotoKeys: ['Upload the ID photo again'] } });
    const resent = !!o.returnReason;
    await prisma.owner.update({
      where: { id: o.id },
      data: {
        idType: d.idType,
        idNumber: d.idNumber,
        idPhotoKeys: keys,
        returnReason: null,
        submittedAt: new Date(),
      },
    });
    await logActivity(
      'owner',
      o.id,
      resent ? 'resubmitted' : 'id-sent',
      resent
        ? `${o.fullName} corrected the registration and sent it for review again`
        : `${o.fullName} sent their ID for verification`,
      o.fullName,
    );
    res.json({ ok: true });
  }),
);

/** Map of disease activity for the owner: active zones, confirmed cases (unnamed) and their farms. */
myRouter.get(
  '/map',
  ah(async (req, res) => {
    const [zones, cases, farms] = await Promise.all([
      prisma.monitoringZone.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' } }),
      prisma.diseaseCase.findMany({
        where: { status: 'POSITIVE', closedAt: null, voidedAt: null, lat: { not: null }, lng: { not: null } },
        select: {
          id: true,
          code: true,
          disease: true,
          species: true,
          barangay: true,
          lat: true,
          lng: true,
          reportedAt: true,
          ownerId: true,
        },
      }),
      prisma.farm.findMany({
        where: { ownerId: me(req), archived: false, lat: { not: null }, lng: { not: null } },
        select: {
          id: true,
          name: true,
          lat: true,
          lng: true,
          groups: { where: { archived: false, count: { gt: 0 } }, select: { species: true, count: true } },
        },
      }),
    ]);
    const mine = new Set((await myAlerts(me(req))).map((a) => a.zoneId));
    // The livestock a zone is about: the species of its case (only farms raising it are at risk).
    const zoneCases = await prisma.diseaseCase.findMany({
      where: { id: { in: zones.map((z) => z.caseId).filter((x): x is number => x != null) } },
      select: { id: true, species: true },
    });
    const speciesOf = new Map(zoneCases.map((c) => [c.id, c.species]));
    const livestock = (f: (typeof farms)[number]) =>
      [...new Map(f.groups.map((g) => [g.species, 0])).keys()].map((sp) => ({
        species: sp,
        count: f.groups.filter((g) => g.species === sp).reduce((a, g) => a + g.count, 0),
      }));
    // The owner's latest answer to "How are your animals?" for each farm and zone.
    const checks = await prisma.zoneCheck.findMany({
      where: { ownerId: me(req), zoneId: { in: zones.map((z) => z.id) } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      zones: zones.map((z) => {
        const risk = atRiskSpecies(z.disease, z.caseId ? speciesOf.get(z.caseId) : null);
        const species = risk.length ? risk.join(', ') : null;
        // My own farms inside this monitoring area (other owners' farms are never shown).
        const myFarms = farms
          .map((f) => ({
            id: f.id,
            name: f.name,
            distanceM: roundDistance(distanceMeters(z.lat, z.lng, f.lat!, f.lng!)),
            livestock: livestock(f),
          }))
          .filter((f) => f.distanceM <= z.radiusM)
          .map((f) => {
            const last = checks.find((c) => c.zoneId === z.id && c.farmId === f.id);
            return {
              ...f,
              atRisk: !risk.length || f.livestock.some((l) => risk.includes(l.species)),
              lastCheck: last ? { status: last.status, at: last.createdAt } : null,
            };
          })
          .sort((a, b) => a.distanceM - b.distanceM);
        return {
          id: z.id,
          code: z.code,
          disease: z.disease,
          species,
          barangay: z.barangay,
          lat: z.lat,
          lng: z.lng,
          radiusM: z.radiusM,
          guidance: z.guidance,
          since: z.createdAt,
          affectsMe: mine.has(z.id),
          myFarms,
        };
      }),
      cases: cases.map((c) => ({
        code: c.code,
        disease: c.disease,
        species: c.species,
        barangay: c.barangay,
        lat: c.lat,
        lng: c.lng,
        reportedAt: ymd(c.reportedAt),
        mine: c.ownerId === me(req),
      })),
      farms: farms.map((f) => ({ id: f.id, name: f.name, lat: f.lat, lng: f.lng, livestock: livestock(f) })),
    });
  }),
);

/** The address of a GPS point (farm form). When the map service is down, the nearest barangay only. */
myRouter.get(
  '/geocode/reverse',
  ah(async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
      throw badRequest('Invalid coordinates');
    try {
      res.json(await reverseGeocode(lat, lng));
    } catch {
      res.json({ address: '', barangay: nearestBarangay(lat, lng) });
    }
  }),
);

/* ---------------- farm registration ---------------- */

const checkPin = (lat: number, lng: number) => {
  if (!insideNaga(lat, lng))
    throw badRequest('Validation failed', {
      fieldErrors: {
        lat: [
          'This location is outside Naga City. Move the pin to where the farm is, or ask the office for help.',
        ],
      },
    });
};

myRouter.post(
  '/farms',
  ah(async (req, res) => {
    const d = parse(farmRegistrationSchema, req.body);
    checkPin(d.lat, d.lng);
    const owner = await prisma.owner.findUnique({ where: { id: me(req) } });
    if (!owner || !['ACTIVE', 'PENDING'].includes(owner.status))
      throw badRequest('Your registration is not active. Contact the City Veterinary Office.');
    // The same farm sent twice (same name, still waiting) is refused.
    const again = await prisma.farmRegistration.findFirst({
      where: { ownerId: owner.id, name: d.name, status: { in: ['PENDING', 'RETURNED'] } },
    });
    if (again)
      throw badRequest('Validation failed', {
        fieldErrors: { name: [`You already sent "${d.name}" (${again.code}). It is waiting for review.`] },
      });
    const reg = await prisma.$transaction(async (tx) => {
      const c = await tx.farmRegistration.create({
        data: {
          code: tempCode(),
          ownerId: owner.id,
          name: d.name,
          type: d.type,
          barangay: d.barangay,
          zone: d.zone ?? null,
          address: d.address ?? null,
          lat: d.lat,
          lng: d.lng,
          gpsAccuracy: d.gpsAccuracy ?? null,
          livestock: d.livestock,
          photoKeys: d.photoKeys.length ? d.photoKeys : undefined,
        },
      });
      return tx.farmRegistration.update({ where: { id: c.id }, data: { code: displayCode('REG', c.id) } });
    });
    await logActivity(
      'owner',
      owner.id,
      'farm-registration',
      `${owner.fullName} sent farm registration ${reg.code} (${reg.name})`,
      owner.fullName,
    );
    res.status(201).json(reg);
  }),
);

/** Correct and send again a registration that is still pending or was returned. */
myRouter.patch(
  '/registrations/:id',
  ah(async (req, res) => {
    const d = parse(farmRegistrationSchema, req.body);
    checkPin(d.lat, d.lng);
    const reg = await prisma.farmRegistration.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
    if (!reg) throw notFound('Registration');
    if (!['PENDING', 'RETURNED'].includes(reg.status))
      throw badRequest('This registration was already decided and can no longer be changed.');
    const r = await prisma.farmRegistration.update({
      where: { id: reg.id },
      data: {
        name: d.name,
        type: d.type,
        barangay: d.barangay,
        zone: d.zone ?? null,
        address: d.address ?? null,
        lat: d.lat,
        lng: d.lng,
        gpsAccuracy: d.gpsAccuracy ?? null,
        livestock: d.livestock,
        ...(d.photoKeys.length ? { photoKeys: d.photoKeys } : {}),
        status: 'PENDING',
        returnReason: null,
      },
    });
    res.json(r);
  }),
);

/** The owner's missing-animal reports. */
myRouter.get(
  '/missing',
  ah(async (req, res) => {
    const rows = await prisma.missingReport.findMany({
      where: { ownerId: me(req) },
      orderBy: { createdAt: 'desc' },
    });
    res.json(await serializeMissing(rows));
  }),
);

/** Report a missing animal from the owner app; the office is told at once. */
myRouter.post(
  '/missing',
  ah(async (req, res) => {
    const d = parse(missingReportSchema, req.body);
    const m = await createMissing({ ...d, ownerId: me(req) }, 'OWNER_APP', req.user?.name);
    res.status(201).json(m);
  }),
);

/** Everything the office has on record for the owner, to print or save as PDF. */
myRouter.get(
  '/records',
  ah(async (req, res) => {
    const ownerId = me(req);
    const o = await prisma.owner.findUniqueOrThrow({ where: { id: ownerId } });
    const farms = await prisma.farm.findMany({
      where: { ownerId, archived: false },
      include: { groups: { where: { archived: false } } },
      orderBy: { id: 'asc' },
    });
    const animals = await prisma.animal.findMany({
      where: { status: { in: ['ACTIVE', 'MISSING'] }, group: { farm: { ownerId } } },
      include: { chip: true, group: { select: { farm: { select: { name: true } } } } },
      orderBy: { id: 'asc' },
    });
    const since = new Date(Date.now() - 3 * 365 * 86400000);
    const services = await prisma.vaccination.findMany({
      where: { voidedAt: null, farm: { ownerId }, date: { gte: since } },
      include: { farm: { select: { name: true } }, animal: { select: { code: true } } },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    res.json({
      printedAt: new Date(),
      owner: {
        code: o.code,
        fullName: o.fullName,
        barangay: o.barangay,
        contact: o.contact,
        registeredAt: ymd(o.registeredAt),
      },
      farms: farms.map((f) => ({
        code: f.code,
        name: f.name,
        barangay: f.barangay,
        livestock: f.groups.filter((g) => g.count > 0).map((g) => ({ species: g.species, count: g.count })),
      })),
      animals: animals.map((a) => ({
        code: a.code,
        earTag: a.earTag,
        chip: a.chip ? fmtChip(a.chip.number) : null,
        species: a.species,
        sex: a.sex,
        breed: a.breed,
        status: a.status,
        farmName: a.group.farm.name,
      })),
      services: services.map((v) => ({
        code: v.code,
        date: ymd(v.date),
        type: SERVICE_TYPE_LABELS[v.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? v.serviceType,
        product: v.vaccine ?? v.serviceOther,
        species: v.species,
        count: v.count,
        animal: v.animal?.code ?? null,
        farmName: v.farm.name,
        nextDate: ymd(v.nextDate),
        by: v.administeredBy,
      })),
    });
  }),
);

/* ---------------- my livestock and QR tags ---------------- */

/** Every animal with its own tag on the owner's farms, with the code its QR holds. */
myRouter.get(
  '/livestock',
  ah(async (req, res) => {
    const ownerId = me(req);
    const [animals, claims] = await Promise.all([
      prisma.animal.findMany({
        where: { status: { in: ['ACTIVE', 'MISSING'] }, group: { farm: { ownerId } } },
        include: { chip: true, group: { include: { farm: true } } },
        orderBy: { id: 'asc' },
      }),
      prisma.animalClaim.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    const farms = await prisma.farm.findMany({
      where: { id: { in: claims.map((c) => c.farmId) } },
      select: { id: true, name: true },
    });
    const fBy = new Map(farms.map((f) => [f.id, f.name]));
    res.json({
      animals: animals.map((a) => ({
        id: a.id,
        code: a.code,
        qrCode: a.earTag && isQrTagCode(a.earTag) ? a.earTag : a.code,
        earTag: a.earTag,
        chip: a.chip ? fmtChip(a.chip.number) : null,
        species: a.species,
        sex: a.sex,
        breed: a.breed,
        estimatedAge: a.estimatedAge,
        markings: a.markings,
        status: a.status,
        photoKeys: (a.photoKeys as string[] | null) ?? [],
        farmId: a.group.farm.id,
        farmName: a.group.farm.name,
      })),
      claims: claims.map((c) => serializeClaim(c, { farmName: fBy.get(c.farmId) })),
    });
  }),
);

/** One of the owner's animals with its service history (opened by scanning its tag). */
myRouter.get(
  '/livestock/:id',
  ah(async (req, res) => {
    const a = await prisma.animal.findFirst({
      where: { id: idParam(req), group: { farm: { ownerId: me(req) } } },
      include: { chip: true, group: { include: { farm: true } } },
    });
    if (!a) throw notFound('Animal');
    const services = await prisma.vaccination.findMany({
      where: { animalId: a.id, voidedAt: null },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    // Visits on this farm today (or done) the owner has not confirmed yet: scanning the tag on the
    // day of the service shows them with a Confirm button.
    const toConfirm = await prisma.serviceRequest.findMany({
      where: {
        farmId: a.group.farmId,
        ownerConfirmedAt: null,
        OR: [
          { status: { in: ['ONGOING', 'DONE'] }, updatedAt: { gte: new Date(Date.now() - 30 * 86400000) } },
          { status: 'SCHEDULED', scheduledDate: { lte: dateOnly(isoDate())! } },
        ],
      },
      orderBy: { id: 'desc' },
      take: 5,
    });
    res.json({
      id: a.id,
      code: a.code,
      qrCode: a.earTag && isQrTagCode(a.earTag) ? a.earTag : a.code,
      earTag: a.earTag,
      chip: a.chip ? fmtChip(a.chip.number) : null,
      species: a.species,
      sex: a.sex,
      breed: a.breed,
      estimatedAge: a.estimatedAge,
      markings: a.markings,
      status: a.status,
      photoKeys: (a.photoKeys as string[] | null) ?? [],
      farmId: a.group.farm.id,
      farmName: a.group.farm.name,
      toConfirm: toConfirm.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        serviceLabel: SERVICE_TYPE_LABELS[r.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? r.serviceType,
        scheduledDate: ymd(r.scheduledDate),
      })),
      services: services.map((v) => ({
        id: v.id,
        date: ymd(v.date),
        type: v.serviceType,
        typeLabel: SERVICE_TYPE_LABELS[v.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? v.serviceType,
        product: v.vaccine ?? v.serviceOther,
        doseNumber: v.doseNumber,
        nextDate: ymd(v.nextDate),
      })),
    });
  }),
);

/**
 * What the owner scanned: one of their animals, a blank office tag they can register an animal
 * with, or something that is not theirs (no details are shown about other owners' animals).
 */
myRouter.get(
  '/scan',
  ah(async (req, res) => {
    const ownerId = me(req);
    const r = (await scanLookupAll(String(req.query.q ?? ''))) as any;
    if (r.found === 'animal' && r.animal) {
      if (r.animal.ownerId === ownerId)
        return res.json({ found: 'mine', animalId: r.animal.id, code: r.animal.code });
      return res.json({ found: 'other', message: 'This animal is registered to another owner.' });
    }
    if (r.found === 'tag') {
      const t = r.tag;
      if (t.status !== 'AVAILABLE')
        return res.json({
          found: 'none',
          message: `Tag ${t.code} is already used or voided. Ask the office for a new tag.`,
        });
      if (t.pendingClaim) {
        const mine = await prisma.animalClaim.findFirst({ where: { id: t.pendingClaim.id, ownerId } });
        return res.json(
          mine
            ? {
                found: 'claimed',
                code: t.code,
                message: `You already sent this tag (${mine.code}). The office is checking it.`,
              }
            : { found: 'none', message: `Tag ${t.code} was already used by another owner.` },
        );
      }
      return res.json({ found: 'blank', code: t.code });
    }
    if (r.found === 'owner' && r.owner?.id === ownerId) return res.json({ found: 'me' });
    res.json({
      found: 'none',
      message: r.problem ?? 'This code is not one of your animals or a blank tag from the office.',
    });
  }),
);

/** Register an animal by scanning a blank tag: the office checks it before it is recorded. */
myRouter.post(
  '/claims',
  ah(async (req, res) => {
    const d = parse(animalClaimSchema, req.body);
    const ownerId = me(req);
    const farm = await myFarm(req, d.farmId);
    if (farm.archived)
      throw badRequest('Validation failed', { fieldErrors: { farmId: ['Pick a verified farm'] } });
    if (!(SPECIES as readonly string[]).includes(d.species))
      throw badRequest('Validation failed', { fieldErrors: { species: ['Select the kind of animal'] } });
    const tag = await prisma.qrTag.findUnique({ where: { code: d.tagCode } });
    if (!tag)
      throw badRequest('Validation failed', {
        fieldErrors: { tagCode: [`${d.tagCode} is not a tag from the office`] },
      });
    if (tag.status !== 'AVAILABLE')
      throw badRequest('Validation failed', {
        fieldErrors: { tagCode: [`${d.tagCode} is already used. Ask the office for a new tag.`] },
      });
    if (await prisma.animalClaim.findFirst({ where: { tagCode: d.tagCode, status: 'PENDING' } }))
      throw badRequest('Validation failed', {
        fieldErrors: { tagCode: [`${d.tagCode} was already sent and is being checked`] },
      });
    const c = await prisma.$transaction(async (tx) => {
      const created = await tx.animalClaim.create({
        data: {
          code: tempCode(),
          ownerId,
          farmId: farm.id,
          tagCode: d.tagCode,
          species: d.species,
          sex: d.sex,
          breed: d.breed ?? null,
          estimatedAge: d.estimatedAge ?? null,
          markings: d.markings ?? null,
          photoKeys: d.photoKeys ?? [],
        },
      });
      const c = await tx.animalClaim.update({
        where: { id: created.id },
        data: { code: displayCode('CLM', created.id) },
      });
      await logActivity(
        'animalClaim',
        c.id,
        'sent',
        `${d.species} with tag ${d.tagCode} on ${farm.name}`,
        req.user?.name,
        tx,
      );
      return c;
    });
    res.status(201).json(serializeClaim(c, { farmName: farm.name }));
  }),
);

myRouter.post(
  '/claims/:id/cancel',
  ah(async (req, res) => {
    const c = await prisma.animalClaim.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
    if (!c) throw notFound('Registration');
    if (c.status !== 'PENDING')
      throw badRequest('Only a registration still waiting for the office can be cancelled.');
    await prisma.animalClaim.update({ where: { id: c.id }, data: { status: 'CANCELLED' } });
    res.json({ ok: true });
  }),
);

/** Suggested dates for a service the owner wants (the office still confirms the date). */
myRouter.get(
  '/suggest-dates',
  ah(async (req, res) => res.json(await ownerSuggest(req, me(req)))),
);

myRouter.get(
  '/farms/:id',
  ah(async (req, res) => {
    const farm = await myFarm(req, idParam(req));
    const [groups, requests, services, animals] = await Promise.all([
      prisma.populationGroup.findMany({
        where: { farmId: farm.id, archived: false },
        orderBy: { id: 'asc' },
      }),
      prisma.populationRequest.findMany({ where: { farmId: farm.id }, orderBy: { id: 'desc' }, take: 30 }),
      prisma.vaccination.findMany({
        where: { farmId: farm.id, voidedAt: null },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        take: 30,
      }),
      // Animals with their own ear tag or RFID chip (owners see the numbers; only the office changes them).
      prisma.animal.findMany({
        where: { status: 'ACTIVE', group: { farmId: farm.id } },
        include: { chip: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    res.json({
      id: farm.id,
      code: farm.code,
      name: farm.name,
      animals: animals.map((a) => ({
        id: a.id,
        code: a.code,
        species: a.species,
        sex: a.sex,
        earTag: a.earTag,
        chip: a.chip ? fmtChip(a.chip.number) : null,
      })),
      type: farm.type,
      barangay: farm.barangay,
      address: farm.address,
      lat: farm.lat,
      lng: farm.lng,
      status: farm.archived ? 'INACTIVE' : 'VERIFIED',
      livestock: groups.map((g) => ({ species: g.species, count: g.count, lastVerified: g.lastVerified })),
      requests,
      services: services.map((v) => ({
        id: v.id,
        date: ymd(v.date),
        service:
          v.serviceType === 'OTHER' && v.serviceOther
            ? `Other: ${v.serviceOther}`
            : (SERVICE_TYPE_LABELS[v.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? v.serviceType),
        product: v.vaccine,
        species: v.species,
        heads: v.count,
        by: v.administeredBy,
        nextDate: ymd(v.nextDate),
      })),
    });
  }),
);

/* ---------------- head count ---------------- */

/**
 * One head count change sent by the owner. Normal changes are applied at once; unusually large ones
 * wait for a reviewer. Throws a field error for "quantity" when the change is not possible.
 */
async function ownerChange(
  req: Request,
  farm: { id: number; name: string },
  d: { species: string; reason: PopReason; quantity: number; note?: string | null },
) {
  const reason = d.reason;
  if (reason !== 'CORRECTION' && reason !== 'MONTHLY_COUNT' && d.quantity < 1)
    throw badRequest('Validation failed', { fieldErrors: { quantity: ['Enter at least 1'] } });
  const group = await prisma.populationGroup.findFirst({
    where: { farmId: farm.id, species: d.species, archived: false },
    orderBy: { id: 'asc' },
  });
  const before = group?.count ?? 0;
  const delta = requestedDelta(reason, d.quantity, before);
  if (delta === 0)
    throw badRequest('Validation failed', {
      fieldErrors: { quantity: [`The record already shows ${before} ${d.species}.`] },
    });
  if (before + delta < 0)
    throw badRequest('Validation failed', {
      fieldErrors: {
        quantity: [
          `Only ${before} ${d.species} are recorded on ${farm.name}, so ${d.quantity} cannot be removed.`,
        ],
      },
    });
  const waiting = await prisma.populationRequest.findFirst({
    where: { farmId: farm.id, species: d.species, status: 'PENDING' },
  });
  if (waiting)
    throw badRequest(
      `An earlier ${d.species} update for ${farm.name} is still waiting for review. Wait for it, or cancel it first.`,
    );
  const s = await getSettings();
  const flag = flagReason(delta, before, s);
  const by = req.user!.name;
  return prisma.$transaction(async (tx) => {
    const r = await tx.populationRequest.create({
      data: {
        ownerId: me(req),
        farmId: farm.id,
        groupId: group?.id ?? null,
        species: d.species,
        reason,
        quantity: delta,
        before,
        after: before + delta,
        note: d.note ?? null,
        flagged: !!flag,
        flagReason: flag,
        createdBy: by,
      },
    });
    // Normal changes are accepted at once; unusual ones wait for a reviewer.
    if (!flag) {
      await applyPopulationRequest(tx, r, 'System');
      // The owner's monthly count is this month's count of that livestock.
      if (reason === 'MONTHLY_COUNT')
        await tx.populationGroup.updateMany({
          where: { farmId: farm.id, species: d.species, archived: false },
          data: { lastVerified: isoMonth() },
        });
    }
    return tx.populationRequest.findUnique({ where: { id: r.id } });
  });
}

myRouter.post(
  '/population',
  ah(async (req, res) => {
    const d = parse(populationRequestSchema, req.body);
    const farm = await myFarm(req, d.farmId);
    if (farm.archived) throw badRequest('This farm is inactive. Contact the City Veterinary Office.');
    res.status(201).json(await ownerChange(req, farm, { ...d, reason: d.reason as PopReason }));
  }),
);

/**
 * "How are your animals?" from a monitoring-zone alert. "All are OK" counts as the farm's check
 * for the zone (the office does not need to visit only to ask). "Some are sick" is sent with a
 * sick-animal report instead (POST /reports with zoneId).
 */
myRouter.post(
  '/zones/:id/check',
  ah(async (req, res) => {
    const zoneId = idParam(req);
    const d = parse(zoneCheckSchema, req.body);
    const zone = await prisma.monitoringZone.findUnique({ where: { id: zoneId } });
    if (!zone || zone.status !== 'ACTIVE') throw badRequest('This monitoring area has been lifted.');
    const farm = await prisma.farm.findFirst({ where: { id: d.farmId, ownerId: me(req), archived: false } });
    if (!farm || farm.lat == null || farm.lng == null) throw notFound('Farm');
    if (distanceMeters(zone.lat, zone.lng, farm.lat, farm.lng) > zone.radiusM)
      throw badRequest('This farm is not inside the monitoring area.');
    if (d.status === 'SICK') throw badRequest('Send a sick-animal report for this farm.');
    const c = await prisma.zoneCheck.create({
      data: { zoneId, farmId: farm.id, ownerId: me(req), status: 'OK' },
    });
    await logActivity(
      'farm',
      farm.id,
      'zone-check',
      `Owner answered for ${zone.code}: all animals at ${farm.name} are OK`,
      req.user?.name,
    );
    res.status(201).json({ id: c.id, status: c.status, at: c.createdAt });
  }),
);

/**
 * The monthly head count: the owner enters how many head of each kind of livestock are on the farm
 * today (and can add a new kind). Unchanged counts are confirmed for this month; changes go through
 * the same checks as a head count update.
 */
myRouter.post(
  '/farms/:id/monthly-count',
  ah(async (req, res) => {
    const farm = await myFarm(req, idParam(req));
    if (farm.archived) throw badRequest('This farm is inactive. Contact the City Veterinary Office.');
    const d = parse(monthlyCountSchema, req.body);
    const seen = new Set<string>();
    for (const c of d.counts) {
      if (seen.has(c.species))
        throw badRequest('Validation failed', { fieldErrors: { counts: [`${c.species} is listed twice.`] } });
      seen.add(c.species);
    }
    const groups = await prisma.populationGroup.findMany({ where: { farmId: farm.id, archived: false } });
    const out = {
      confirmed: [] as string[],
      updated: [] as string[],
      waiting: [] as string[],
      problems: [] as string[],
    };
    for (const c of d.counts) {
      const mine = groups.filter((g) => g.species === c.species);
      const now = mine.reduce((a, g) => a + g.count, 0);
      if (now === c.count) {
        if (!mine.length) continue; // a new kind with 0 head: nothing to record
        await prisma.$transaction(async (tx) => {
          await tx.populationGroup.updateMany({
            where: { id: { in: mine.map((g) => g.id) } },
            data: { lastVerified: isoMonth() },
          });
          for (const g of mine)
            await tx.populationUpdate.create({
              data: {
                groupId: g.id,
                month: isoMonth(),
                count: g.count,
                previous: g.count,
                change: 0,
                reason: 'Monthly count by the owner: no change',
                kind: 'VERIFIED',
                createdBy: req.user!.name,
              },
            });
        });
        out.confirmed.push(c.species);
        continue;
      }
      try {
        const r = await ownerChange(req, farm, {
          species: c.species,
          reason: 'MONTHLY_COUNT',
          quantity: c.count,
          note: d.note ?? null,
        });
        (r?.status === 'PENDING' ? out.waiting : out.updated).push(c.species);
      } catch (e) {
        const fe = (e as { fieldErrors?: Record<string, string[]> }).fieldErrors;
        out.problems.push(fe?.quantity?.[0] ?? (e instanceof Error ? e.message : `${c.species}: not saved`));
      }
    }
    await logActivity(
      'farm',
      farm.id,
      'monthly-count',
      `${farm.name}: monthly count sent by the owner (${[
        out.confirmed.length && `${out.confirmed.length} unchanged`,
        out.updated.length && `${out.updated.length} updated`,
        out.waiting.length && `${out.waiting.length} waiting for review`,
      ]
        .filter(Boolean)
        .join(', ')})`,
      req.user!.name,
    );
    res.json(out);
  }),
);

myRouter.get(
  '/population',
  ah(async (req, res) => {
    const rows = await prisma.populationRequest.findMany({
      where: { ownerId: me(req) },
      orderBy: { id: 'desc' },
      take: 100,
    });
    const farms = await prisma.farm.findMany({
      where: { ownerId: me(req) },
      select: { id: true, name: true },
    });
    res.json(
      rows.map((r) => ({
        ...r,
        farmName: farms.find((f) => f.id === r.farmId)?.name ?? '',
        reasonLabel: POP_REASON_LABELS[r.reason as PopReason] ?? r.reason,
      })),
    );
  }),
);

/** An owner may cancel their own update while it is still waiting for review. */
myRouter.post(
  '/population/:id/cancel',
  ah(async (req, res) => {
    const r = await prisma.populationRequest.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
    if (!r) throw notFound('Update');
    if (r.status !== 'PENDING') throw badRequest('This update was already decided.');
    await prisma.populationRequest.update({
      where: { id: r.id },
      data: {
        status: 'CANCELLED',
        decidedBy: req.user!.name,
        decidedAt: new Date(),
        decisionNote: 'Cancelled by the owner',
      },
    });
    res.json({ ok: true });
  }),
);

/* ---------------- disease reports ---------------- */

const reportInclude = { messages: { orderBy: { id: 'asc' as const } } };

/** What the owner may see of a case on their own farm: the stage, results and actions. No staff notes. */
async function caseForOwner(caseId: number, ownerId: number) {
  const c = await prisma.diseaseCase.findFirst({
    where: { id: caseId, ownerId, voidedAt: null },
    include: {
      farm: { select: { name: true } },
      labRecords: { where: { voidedAt: null }, orderBy: { id: 'asc' } },
      responses: { orderBy: { date: 'asc' } },
      assignedTo: { select: { name: true } },
    },
  });
  if (!c) return null;
  const stage = stageOfCase({ ...c, zoneActive: (await casesWithActiveZone([c.id])).has(c.id) });
  return {
    id: c.id,
    code: c.code,
    disease: c.disease,
    species: c.species,
    farmName: c.farm.name,
    reportedAt: ymd(c.reportedAt),
    stage,
    stageLabel: CASE_STAGE_LABELS[stage],
    assignedTo: c.assignedTo?.name ?? null,
    closedAt: c.closedAt,
    closureOutcome: c.closureOutcome,
    labResults: c.labRecords.map((l) => ({
      sampleId: l.sampleId,
      sampleType: l.sampleType,
      test: l.testMethod,
      collectedAt: ymd(l.collectedAt),
      result: l.result,
      resultDate: ymd(l.resultDate),
    })),
    actions: c.responses
      .filter((r) => !r.voidedAt)
      .map((r) => ({
        type: r.type,
        status: r.status,
        date: ymd(r.date),
        endDate: ymd(r.endDate),
        heads: r.heads,
      })),
  };
}

myRouter.get(
  '/reports',
  ah(async (req, res) => {
    const ownerId = me(req);
    const [reports, cases, farms] = await Promise.all([
      prisma.diseaseReport.findMany({ where: { ownerId }, orderBy: { id: 'desc' } }),
      prisma.diseaseCase.findMany({
        where: { ownerId, voidedAt: null },
        include: { responses: true, farm: { select: { name: true } } },
        orderBy: { id: 'desc' },
      }),
      prisma.farm.findMany({ where: { ownerId }, select: { id: true, name: true } }),
    ]);
    const linked = new Set(reports.map((r) => r.caseId).filter(Boolean));
    const zoned = await casesWithActiveZone(cases.map((c) => c.id));
    const stageFor = (r: (typeof reports)[number]): CaseStage => {
      if (r.status === 'REJECTED') return 'REJECTED';
      if (r.status === 'INFO_REQUESTED') return 'INFO_REQUESTED';
      const c = r.caseId ? cases.find((x) => x.id === r.caseId) : null;
      return c ? stageOfCase({ ...c, zoneActive: zoned.has(c.id) }) : 'REPORTED';
    };
    res.json([
      ...reports.map((r) => {
        const stage = stageFor(r);
        return {
          key: String(r.id),
          code: r.code,
          farmName: farms.find((f) => f.id === r.farmId)?.name ?? '',
          species: r.species,
          affected: r.affected,
          date: r.createdAt,
          stage,
          stageLabel: CASE_STAGE_LABELS[stage],
          caseCode: cases.find((c) => c.id === r.caseId)?.code ?? null,
        };
      }),
      // Cases the office recorded itself for this owner's farm (a report by phone, for example).
      ...cases
        .filter((c) => !linked.has(c.id))
        .map((c) => {
          const stage = stageOfCase({ ...c, zoneActive: zoned.has(c.id) });
          return {
            key: `case-${c.id}`,
            code: c.code,
            farmName: c.farm.name,
            species: c.species,
            affected: c.affected,
            date: c.createdAt,
            stage,
            stageLabel: CASE_STAGE_LABELS[stage],
            caseCode: c.code,
          };
        }),
    ]);
  }),
);

myRouter.get(
  '/reports/:key',
  ah(async (req, res) => {
    const ownerId = me(req);
    const key = String(req.params.key);
    if (key.startsWith('case-')) {
      const c = await caseForOwner(Number(key.slice(5)), ownerId);
      if (!c) throw notFound('Report');
      return res.json({ report: null, case: c, stage: c.stage, stageLabel: c.stageLabel });
    }
    const r = await prisma.diseaseReport.findFirst({
      where: { id: Number(key) || 0, ownerId },
      include: reportInclude,
    });
    if (!r) throw notFound('Report');
    const c = r.caseId ? await caseForOwner(r.caseId, ownerId) : null;
    const farm = await prisma.farm.findUnique({ where: { id: r.farmId }, select: { name: true } });
    const stage: CaseStage =
      r.status === 'REJECTED'
        ? 'REJECTED'
        : r.status === 'INFO_REQUESTED'
          ? 'INFO_REQUESTED'
          : (c?.stage ?? 'REPORTED');
    res.json({
      report: {
        id: r.id,
        code: r.code,
        farmName: farm?.name ?? '',
        species: r.species,
        symptoms: r.symptoms,
        signs: r.signs ?? [],
        affected: r.affected,
        deaths: r.deaths,
        observedAt: ymd(r.observedAt),
        createdAt: r.createdAt,
        photos: fileUrls(r.photoKeys),
        status: r.status,
        rejectReason: r.rejectReason,
        messages: r.messages.map((m) => ({
          id: m.id,
          fromOwner: m.fromOwner,
          // Staff are shown as the office, not by name.
          by: m.fromOwner ? 'You' : 'City Veterinary Office',
          text: m.text,
          photos: fileUrls(m.photoKeys),
          at: m.createdAt,
        })),
      },
      case: c,
      stage,
      stageLabel: CASE_STAGE_LABELS[stage],
    });
  }),
);

myRouter.post(
  '/reports',
  ah(async (req, res) => {
    const d = parse(diseaseReportSchema, req.body);
    const farm = await myFarm(req, d.farmId);
    if (farm.archived) throw badRequest('This farm is inactive. Contact the City Veterinary Office.');
    const open = await prisma.diseaseReport.findFirst({
      where: { farmId: farm.id, species: d.species, status: { in: ['REPORTED', 'INFO_REQUESTED'] } },
    });
    if (open)
      throw new HttpError(
        409,
        `You already sent report ${open.code} for the ${d.species} on ${farm.name} and it is still being reviewed. Open it and add a reply instead of sending it again.`,
        { reportId: open.id },
      );
    // The phone's location when it is on and inside the city; otherwise the farm's own location.
    const gps = d.lat != null && d.lng != null && insideNaga(d.lat, d.lng);
    const lat = gps ? d.lat! : farm.lat;
    const lng = gps ? d.lng! : farm.lng;
    const distance =
      gps && farm.lat != null && farm.lng != null
        ? Math.round(distanceMeters(d.lat!, d.lng!, farm.lat, farm.lng))
        : null;
    const owner = await prisma.owner.findUnique({ where: { id: me(req) } });
    const r = await prisma.$transaction(async (tx) => {
      const c = await tx.diseaseReport.create({
        data: {
          code: tempCode(),
          ownerId: me(req),
          farmId: farm.id,
          species: d.species,
          symptoms: d.symptoms,
          signs: d.signs,
          affected: d.affected,
          deaths: d.deaths,
          observedAt: dateOnly(d.observedAt ?? isoDate())!,
          photoKeys: d.photoKeys,
          lat,
          lng,
          gpsAccuracy: gps ? (d.gpsAccuracy ?? null) : null,
          locationSource: gps ? 'PHONE_GPS' : 'FARM',
          distanceFromFarm: distance,
        },
      });
      const rr = await tx.diseaseReport.update({
        where: { id: c.id },
        data: { code: displayCode('RPT', c.id) },
      });
      // Sent from a monitoring-zone alert ("Some are sick"): it counts as the farm's answer.
      if (d.zoneId) {
        const z = await tx.monitoringZone.findUnique({ where: { id: d.zoneId } });
        if (z?.status === 'ACTIVE')
          await tx.zoneCheck.create({
            data: { zoneId: z.id, farmId: farm.id, ownerId: me(req), status: 'SICK', reportId: rr.id },
          });
      }
      await logActivity(
        'farm',
        farm.id,
        'disease-report',
        `${owner?.fullName} reported sick ${d.species} at ${farm.name} (${rr.code}, ${d.affected} affected)`,
        owner?.fullName,
        tx,
      );
      return rr;
    });
    await notifyOwner(me(req), {
      type: 'REPORT',
      title: `Report ${r.code} received`,
      body: `The City Veterinary Office received your report for ${farm.name}. Keep the sick animals away from the others and do not move, sell or slaughter them. You will be told here when the office replies.`,
      link: `/app/reports/${r.id}`,
    });
    res.status(201).json(r);
  }),
);

/** The owner answers a question from the office; the report goes back to the reviewer. */
myRouter.post(
  '/reports/:id/reply',
  ah(async (req, res) => {
    const d = parse(reportReplySchema, req.body);
    const r = await prisma.diseaseReport.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
    if (!r) throw notFound('Report');
    if (!['REPORTED', 'INFO_REQUESTED'].includes(r.status))
      throw badRequest('This report was already decided. Send a new report if there is a new problem.');
    await prisma.$transaction([
      prisma.reportMessage.create({
        data: {
          reportId: r.id,
          fromOwner: true,
          byName: req.user!.name,
          text: d.text,
          photoKeys: d.photoKeys,
        },
      }),
      prisma.diseaseReport.update({ where: { id: r.id }, data: { status: 'REPORTED' } }),
    ]);
    res.status(201).json({ ok: true });
  }),
);

/* ---------------- alerts, notifications, announcements ---------------- */

myRouter.get(
  '/alerts',
  ah(async (req, res) => {
    res.json(await myAlerts(me(req)));
  }),
);

myRouter.get(
  '/notifications',
  ah(async (req, res) => {
    const rows = await prisma.notification.findMany({
      where: { userId: req.user!.id },
      orderBy: { id: 'desc' },
      take: 100,
    });
    res.json(rows);
  }),
);

myRouter.post(
  '/notifications/read',
  ah(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(Number).filter(Boolean) : null;
    const r = await prisma.notification.updateMany({
      where: { userId: req.user!.id, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    res.json({ read: r.count });
  }),
);

/* ---------------- messages with the office ---------------- */

/** The thread: messages and the owner's transactions. Opening it marks everything in it as read. */
myRouter.get(
  '/messages',
  ah(async (req, res) => {
    const ownerId = me(req);
    const items = await ownerThread(ownerId, 'owner');
    await prisma.ownerMessage.updateMany({
      where: { ownerId, fromOwner: false, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ items });
  }),
);

myRouter.post(
  '/messages',
  ah(async (req, res) => {
    const d = parse(ownerMessageSchema, req.body);
    if (d.photoKeys.some((k) => k.startsWith('ids/')))
      throw badRequest('Validation failed', { fieldErrors: { photoKeys: ['Attach the photo again'] } });
    const m = await prisma.ownerMessage.create({
      data: {
        ownerId: me(req),
        fromOwner: true,
        byName: req.user!.name,
        byUserId: req.user!.id,
        text: d.text,
        photoKeys: d.photoKeys,
      },
    });
    res.status(201).json(m);
  }),
);

myRouter.get(
  '/announcements',
  ah(async (req, res) => {
    const ownerId = me(req);
    const [owner, farms, alerts] = await Promise.all([
      prisma.owner.findUnique({ where: { id: ownerId }, select: { barangay: true } }),
      prisma.farm.findMany({ where: { ownerId, archived: false }, select: { barangay: true } }),
      myAlerts(ownerId),
    ]);
    const barangays = [
      ...new Set([owner?.barangay, ...farms.map((f) => f.barangay)].filter(Boolean) as string[]),
    ];
    const rows = await prisma.announcement.findMany({
      where: {
        status: 'PUBLISHED',
        // An announcement past its "show until" day is no longer shown.
        AND: [{ OR: [{ validUntil: null }, { validUntil: { gte: dateOnly(isoDate())! } }] }],
        OR: [
          { audience: 'ALL' },
          { audience: 'BARANGAY', barangay: { in: barangays } },
          { audience: 'ZONE', zoneId: { in: alerts.map((a) => a.zoneId) } },
        ],
      },
      orderBy: { id: 'desc' },
      take: 50,
    });
    res.json(
      rows.map((a) => ({
        id: a.id,
        code: a.code,
        title: a.title,
        body: a.body,
        publishedAt: a.publishedAt,
        category: a.category,
        categoryLabel: ANNOUNCEMENT_CATEGORY_LABELS[a.category as AnnouncementCategory] ?? null,
        eventDate: ymd(a.eventDate),
        eventTime: a.eventTime,
        venue: a.venue,
        species: (a.species as string[] | null) ?? [],
        requirements: a.requirements,
        contactPerson: a.contactPerson,
        contactNumber: a.contactNumber,
        validUntil: ymd(a.validUntil),
      })),
    );
  }),
);

myRouter.get(
  '/settings',
  ah(async (req, res) => {
    const u = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { notifPrefs: true, phone: true, email: true },
    });
    res.json({ muted: (u?.notifPrefs as { muted?: string[] } | null)?.muted ?? [], phone: u?.phone ?? null });
  }),
);
myRouter.put(
  '/settings',
  ah(async (req, res) => {
    const d = parse(notifPrefsSchema, req.body);
    await prisma.user.update({ where: { id: req.user!.id }, data: { notifPrefs: { muted: d.muted } } });
    res.json({ muted: d.muted });
  }),
);

/* ---------------- vaccination ---------------- */

myRouter.get(
  '/vaccination',
  ah(async (req, res) => {
    const ownerId = me(req);
    const farms = await prisma.farm.findMany({
      where: { ownerId, archived: false },
      include: { groups: { where: { archived: false, count: { gt: 0 } } } },
    });
    // Activities in the barangays of the owner's farms and where the owner lives (or for all barangays).
    const owner = await prisma.owner.findUnique({ where: { id: ownerId }, select: { barangay: true } });
    const barangays = [
      ...new Set([...farms.map((f) => f.barangay), ...(owner?.barangay ? [owner.barangay] : [])]),
    ];
    const [activities, signups, submitted, records, requests] = await Promise.all([
      prisma.vaccinationActivity.findMany({
        where: {
          status: { in: ['SCHEDULED', 'ONGOING'] },
          date: { gte: dateOnly(isoDate()) },
          barangay: { in: [...barangays, 'ALL'] },
        },
        orderBy: { date: 'asc' },
      }),
      prisma.activitySignup.findMany({
        where: { ownerId },
        include: { activity: true },
        orderBy: { id: 'desc' },
      }),
      prisma.ownerVaccination.findMany({ where: { ownerId }, orderBy: { id: 'desc' } }),
      prisma.vaccination.findMany({
        where: { farmId: { in: farms.map((f) => f.id) }, voidedAt: null },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
      prisma.serviceRequest.findMany({ where: { ownerId }, orderBy: { id: 'desc' } }),
    ]);
    const offerings = await prisma.serviceOffering.findMany({
      where: { id: { in: requests.map((r) => r.offeringId).filter((x): x is number => !!x) } },
      select: { id: true, name: true, requirements: true, fee: true },
    });
    const farmName = (id: number) => farms.find((f) => f.id === id)?.name ?? '';
    res.json({
      farms: farms.map((f) => ({
        id: f.id,
        name: f.name,
        livestock: f.groups.map((g) => ({ species: g.species, count: g.count })),
      })),
      activities: activities.map((a) => ({
        ...a,
        date: ymd(a.date),
        mySignups: signups.filter((s) => s.activityId === a.id && s.status !== 'CANCELLED'),
      })),
      signups: signups.map((s) => ({
        id: s.id,
        activityId: s.activityId,
        title: s.activity.title,
        date: ymd(s.activity.date),
        farmName: farmName(s.farmId),
        species: s.species,
        heads: s.heads,
        status: s.status,
        activityStatus: s.activity.status,
      })),
      submitted: submitted.map((v) => ({
        ...v,
        date: ymd(v.date),
        farmName: farmName(v.farmId),
        proof: fileUrls(v.proofKeys),
      })),
      records: records.map((v) => ({
        id: v.id,
        date: ymd(v.date),
        service:
          v.serviceType === 'OTHER' && v.serviceOther
            ? `Other: ${v.serviceOther}`
            : (SERVICE_TYPE_LABELS[v.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? v.serviceType),
        product: v.vaccine,
        species: v.species,
        heads: v.count,
        farmName: farmName(v.farmId),
        nextDate: ymd(v.nextDate),
      })),
      requests: requests.map((r) => ({
        ...r,
        preferredDate: ymd(r.preferredDate),
        scheduledDate: ymd(r.scheduledDate),
        farmName: farmName(r.farmId),
        serviceLabel:
          offerings.find((o) => o.id === r.offeringId)?.name ??
          SERVICE_TYPE_LABELS[r.serviceType as keyof typeof SERVICE_TYPE_LABELS] ??
          r.serviceType,
        requirements: offerings.find((o) => o.id === r.offeringId)?.requirements ?? null,
        fee: offerings.find((o) => o.id === r.offeringId)?.fee ?? null,
      })),
    });
  }),
);

myRouter.post(
  '/activities/:id/signup',
  ah(async (req, res) => {
    const d = parse(signupSchema, req.body);
    const farm = await myFarm(req, d.farmId);
    const a = await prisma.vaccinationActivity.findUnique({ where: { id: idParam(req) } });
    if (!a || a.status !== 'SCHEDULED') throw badRequest('This activity is no longer open for sign-up.');
    if (a.barangay !== 'ALL' && a.barangay !== farm.barangay)
      throw badRequest('Validation failed', {
        fieldErrors: { farmId: [`This activity is for farms in ${a.barangay}.`] },
      });
    if (a.species !== 'All' && a.species !== d.species)
      throw badRequest('Validation failed', {
        fieldErrors: { species: [`This activity is for ${a.species}.`] },
      });
    const g = await prisma.populationGroup.findMany({
      where: { farmId: farm.id, species: d.species, archived: false },
    });
    const head = g.reduce((x, y) => x + y.count, 0);
    if (d.heads > head)
      throw badRequest('Validation failed', {
        fieldErrors: {
          heads: [`${farm.name} has only ${head} ${d.species} on record. Update your head count first.`],
        },
      });
    const s = await prisma.activitySignup.upsert({
      where: { activityId_farmId_species: { activityId: a.id, farmId: farm.id, species: d.species } },
      create: { activityId: a.id, ownerId: me(req), farmId: farm.id, species: d.species, heads: d.heads },
      update: { heads: d.heads, status: 'SIGNED_UP' },
    });
    // The owner is told right away that they are on the list, and what to bring where.
    const where = a.venue ? ` at ${a.venue}` : '';
    const message = `You are on the list for ${a.title}: ${fmtDate(a.date)}${a.time ? `, ${a.time}` : ''}${where}. Bring ${d.heads} ${d.species} from ${farm.name}.`;
    await notifyOwner(me(req), {
      type: 'VACCINATION',
      title: `Signed up: ${a.title}`,
      body: message,
      link: '/app/vaccination',
    });
    res.status(201).json({ ...s, message });
  }),
);

myRouter.post(
  '/signups/:id/cancel',
  ah(async (req, res) => {
    const s = await prisma.activitySignup.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
    if (!s) throw notFound('Sign-up');
    if (s.status !== 'SIGNED_UP') throw badRequest('This sign-up can no longer be cancelled.');
    await prisma.activitySignup.update({ where: { id: s.id }, data: { status: 'CANCELLED' } });
    res.json({ ok: true });
  }),
);

/** A vaccination given outside a CVO activity, sent with proof for the office to verify. */
myRouter.post(
  '/vaccinations',
  ah(async (req, res) => {
    const d = parse(ownerVaccinationSchema, req.body);
    const farm = await myFarm(req, d.farmId);
    const v = await prisma.ownerVaccination.create({
      data: {
        ownerId: me(req),
        farmId: farm.id,
        species: d.species,
        vaccine: d.vaccine,
        date: dateOnly(d.date)!,
        heads: d.heads,
        givenBy: d.givenBy,
        proofKeys: d.proofKeys,
      },
    });
    res.status(201).json(v);
  }),
);

myRouter.post(
  '/service-requests',
  ah(async (req, res) => {
    const d = parse(serviceRequestSchema, req.body);
    const farm = await myFarm(req, d.farmId);
    if (d.preferredDate && d.preferredDate < isoDate())
      throw badRequest('Validation failed', {
        fieldErrors: { preferredDate: ['Choose today or a later date'] },
      });
    // A service from the catalog: it must be available now; its kind of service is used.
    const offering = d.offeringId ? await checkOffering(d.offeringId, d.species) : null;
    const r = await prisma.$transaction(async (tx) => {
      const c = await tx.serviceRequest.create({
        data: {
          code: tempCode(),
          ownerId: me(req),
          farmId: farm.id,
          offeringId: offering?.id ?? null,
          serviceType: offering?.serviceType ?? d.serviceType,
          species: d.species ?? null,
          note: d.note ?? null,
          preferredDate: dateOnly(d.preferredDate) ?? null,
        },
      });
      return tx.serviceRequest.update({ where: { id: c.id }, data: { code: displayCode('SRQ', c.id) } });
    });
    res.status(201).json(r);
  }),
);

/** The Service Catalog as owners see it: available or temporarily unavailable, with requirements and fee. */
myRouter.get(
  '/offerings',
  ah(async (_req, res) => {
    res.json(await offeringsFor(false));
  }),
);

async function myRequest(req: Parameters<typeof me>[0]) {
  const r = await prisma.serviceRequest.findFirst({ where: { id: idParam(req), ownerId: me(req) } });
  if (!r) throw notFound('Request');
  return r;
}

/** The owner cancels a request before the visit starts. */
myRouter.post(
  '/service-requests/:id/cancel',
  ah(async (req, res) => {
    const d = parse(requestCancelSchema, req.body ?? {});
    const r = await myRequest(req);
    if (!OWNER_CAN_CHANGE.includes(r.status as ServiceRequestStatus))
      throw badRequest(
        r.status === 'ONGOING'
          ? 'The team has already started. Talk to the staff at the farm.'
          : 'This request is already closed.',
      );
    await prisma.serviceRequest.update({
      where: { id: r.id },
      data: {
        status: 'CANCELLED',
        cancelledBy: req.user?.name ?? 'Owner',
        note: d.reason
          ? `${r.note ? `${r.note}\n` : ''}Cancelled by the owner: ${d.reason}`.slice(0, 500)
          : r.note,
      },
    });
    await logActivity(
      'serviceRequest',
      r.id,
      'cancelled',
      `Cancelled by the owner${d.reason ? `: ${d.reason}` : ''}`,
      req.user?.name,
    );
    res.json({ ok: true });
  }),
);

/** The owner asks for another date. A scheduled visit goes back to the office to set the new date. */
myRouter.post(
  '/service-requests/:id/reschedule',
  ah(async (req, res) => {
    const d = parse(requestRescheduleSchema, req.body);
    const r = await myRequest(req);
    if (!OWNER_CAN_CHANGE.includes(r.status as ServiceRequestStatus))
      throw badRequest('This request can no longer be moved.');
    if (d.preferredDate < isoDate())
      throw badRequest('Validation failed', {
        fieldErrors: { preferredDate: ['Choose today or a later date'] },
      });
    const wasScheduled = r.status === 'SCHEDULED';
    const line = `Asked to move to ${fmtDate(d.preferredDate)}${d.note ? `: ${d.note}` : ''}`;
    await prisma.serviceRequest.update({
      where: { id: r.id },
      data: {
        preferredDate: dateOnly(d.preferredDate),
        rescheduleCount: { increment: 1 },
        note: `${r.note ? `${r.note}\n` : ''}${line}`.slice(-500),
        ...(wasScheduled ? { status: 'APPROVED', scheduledDate: null, scheduledTime: null } : {}),
      },
    });
    await logActivity('serviceRequest', r.id, 'reschedule asked', line, req.user?.name);
    res.json({ ok: true, status: wasScheduled ? 'APPROVED' : r.status });
  }),
);

/** The owner confirms the service was received (on the day, or after it is completed). */
myRouter.post(
  '/service-requests/:id/confirm',
  ah(async (req, res) => {
    const r = await myRequest(req);
    const day = ymd(r.scheduledDate);
    const due =
      r.status === 'ONGOING' ||
      r.status === 'DONE' ||
      (r.status === 'SCHEDULED' && !!day && day <= isoDate());
    if (!due) throw badRequest('You can confirm on the day of the visit or after it.');
    if (r.ownerConfirmedAt) return res.json({ ok: true, already: true });
    await prisma.serviceRequest.update({ where: { id: r.id }, data: { ownerConfirmedAt: new Date() } });
    await logActivity(
      'serviceRequest',
      r.id,
      'confirmed',
      'The owner confirmed the service was received',
      req.user?.name,
    );
    res.json({ ok: true });
  }),
);

/* ---------------- farm summary ---------------- */

/** The owner's own registration and farm summary (to show or print as proof of registration). */
myRouter.get(
  '/summary',
  ah(async (req, res) => {
    const ownerId = me(req);
    const [owner, farms, settings] = await Promise.all([
      prisma.owner.findUnique({ where: { id: ownerId } }),
      prisma.farm.findMany({
        where: { ownerId, archived: false },
        orderBy: { id: 'asc' },
        include: {
          groups: { where: { archived: false, count: { gt: 0 } }, orderBy: { id: 'asc' } },
          vaccinations: { where: { voidedAt: null }, orderBy: { date: 'desc' }, take: 20 },
        },
      }),
      getSettings(),
    ]);
    if (!owner) throw notFound('Owner');
    if (req.query.log === '1')
      await audit({
        tableName: 'Report',
        recordId: owner.code,
        action: 'EXPORT',
        note: `Farm summary of ${owner.fullName} downloaded by the owner`,
      });
    res.json({
      office: { name: settings.officeName, address: settings.officeAddress, contact: settings.officeContact },
      owner: {
        code: owner.code,
        fullName: owner.fullName,
        barangay: owner.barangay,
        zone: owner.zone,
        street: owner.street,
        contact: owner.contact,
        rsbsa: owner.rsbsa,
        status: owner.status,
        registeredAt: owner.registeredAt,
      },
      farms: farms.map((f) => ({
        code: f.code,
        name: f.name,
        type: f.type,
        barangay: f.barangay,
        address: f.address,
        livestock: f.groups.map((g) => ({ species: g.species, count: g.count })),
        total: f.groups.reduce((a, g) => a + g.count, 0),
        services: f.vaccinations.map((v) => ({
          date: ymd(v.date),
          service:
            v.serviceType === 'OTHER' && v.serviceOther
              ? `Other: ${v.serviceOther}`
              : (SERVICE_TYPE_LABELS[v.serviceType as keyof typeof SERVICE_TYPE_LABELS] ?? v.serviceType),
          product: v.vaccine,
          species: v.species,
          heads: v.count,
        })),
      })),
      generatedAt: new Date(),
    });
  }),
);
