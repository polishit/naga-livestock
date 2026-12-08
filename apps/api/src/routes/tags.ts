import { Router } from 'express';
import {
  CLAIM_STATUS_LABELS,
  QR_TAG_STATUS_LABELS,
  claimApproveSchema,
  claimRejectSchema,
  isQrTagCode,
  qrTagCode,
  qrTagGenerateSchema,
  qrTagVoidSchema,
  scanCode,
  SPECIES_ID_LETTER,
  type ClaimStatus,
  type QrTagStatus,
  type Species,
} from '@livestock/shared';
import { prisma, type Prisma } from '../db';
import { displayCode, logActivity, tempCode } from '../lib/activity';
import { ah, badRequest, idParam, notFound, parse, qstr } from '../lib/http';
import { adjustGroupCount } from './population';
import { createGroup, notifyOwner } from '../services/ownerSide';

/**
 * QR ear tags: blank tags printed by the office, bound to an animal when it is registered (the tag
 * code becomes its ear tag), printable labels for animals and owners, and animals owners register
 * in the app by scanning a blank tag.
 */
export const tagsRouter = Router();
type Tx = Prisma.TransactionClient;

export function serializeTag(t: any, animal?: { id: number; code: string; species: string } | null) {
  return {
    id: t.id,
    code: t.code,
    status: t.status,
    statusLabel: QR_TAG_STATUS_LABELS[t.status as QrTagStatus] ?? t.status,
    batch: t.batch,
    animalId: t.animalId,
    animalCode: animal?.code ?? null,
    species: animal?.species ?? null,
    usedAt: t.usedAt,
    voidReason: t.voidReason,
    createdBy: t.createdBy,
    createdAt: t.createdAt,
  };
}

/**
 * An ear tag that is an office QR tag (QT-000001) must be a blank tag from the stock. Marks it used
 * by the animal. Other ear tags (numbers from older plastic tags) are left alone.
 */
export async function bindQrTag(tx: Tx, earTag: string | null | undefined, animalId: number, by?: string) {
  if (!earTag) return;
  const code = scanCode(earTag);
  if (!isQrTagCode(code)) return;
  const tag = await tx.qrTag.findUnique({ where: { code } });
  const fail = (msg: string) => badRequest('Validation failed', { fieldErrors: { earTag: [msg] } });
  if (!tag) throw fail(`${code} is not a QR tag printed by the office. Check the tag and scan again.`);
  if (tag.status === 'VOID')
    throw fail(`${code} was voided (${tag.voidReason ?? 'no reason given'}). Use another tag.`);
  if (tag.status === 'USED' && tag.animalId !== animalId) throw fail(`${code} is already on another animal.`);
  if (tag.status === 'USED') return;
  await tx.qrTag.update({ where: { id: tag.id }, data: { status: 'USED', animalId, usedAt: new Date() } });
  await logActivity('qrTag', tag.id, 'used', `Put on animal #${animalId}`, by, tx);
}

/** A QR tag taken off (replaced by another ear tag): it is voided, paper tags are not reused. */
export async function releaseQrTag(tx: Tx, earTag: string | null | undefined, reason: string, by?: string) {
  if (!earTag || !isQrTagCode(earTag)) return;
  const tag = await tx.qrTag.findUnique({ where: { code: earTag } });
  if (!tag || tag.status !== 'USED') return;
  await tx.qrTag.update({
    where: { id: tag.id },
    data: { status: 'VOID', voidReason: reason.slice(0, 200) },
  });
  await logActivity('qrTag', tag.id, 'voided', reason, by, tx);
}

/** Checks a QR ear tag before an animal is saved (so the form shows the problem on the field). */
export async function checkQrTag(earTag: string | null | undefined, animalId?: number) {
  if (!earTag) return;
  const code = scanCode(earTag);
  if (!isQrTagCode(code)) return;
  const tag = await prisma.qrTag.findUnique({ where: { code } });
  const fail = (msg: string) => badRequest('Validation failed', { fieldErrors: { earTag: [msg] } });
  if (!tag) throw fail(`${code} is not a QR tag printed by the office. Check the tag and scan again.`);
  if (tag.status === 'VOID') throw fail(`${code} was voided. Use another tag.`);
  if (tag.status === 'USED' && tag.animalId !== animalId) throw fail(`${code} is already on another animal.`);
}

tagsRouter.get(
  '/',
  ah(async (req, res) => {
    const status = qstr(req.query.status);
    const batch = qstr(req.query.batch);
    const ids = String(req.query.ids ?? '')
      .split(',')
      .map(Number)
      .filter((n) => n > 0);
    const tags = await prisma.qrTag.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(batch ? { batch } : {}),
        ...(ids.length ? { id: { in: ids } } : {}),
      },
      orderBy: { id: 'desc' },
      take: 2000,
    });
    const animals = await prisma.animal.findMany({
      where: { id: { in: tags.map((t) => t.animalId).filter((x): x is number => !!x) } },
      select: { id: true, code: true, species: true },
    });
    const byId = new Map(animals.map((a) => [a.id, a]));
    res.json(tags.map((t) => serializeTag(t, t.animalId ? byId.get(t.animalId) : null)));
  }),
);

tagsRouter.get(
  '/summary',
  ah(async (_req, res) => {
    const by = await prisma.qrTag.groupBy({ by: ['status'], _count: { _all: true } });
    const n = (s: string) => by.find((x) => x.status === s)?._count._all ?? 0;
    const batches = await prisma.qrTag.groupBy({
      by: ['batch'],
      where: { batch: { not: null } },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: 20,
    });
    const pendingClaims = await prisma.animalClaim.count({ where: { status: 'PENDING' } });
    res.json({
      available: n('AVAILABLE'),
      used: n('USED'),
      void: n('VOID'),
      total: by.reduce((a, x) => a + x._count._all, 0),
      batches: batches.map((b) => ({ batch: b.batch, count: b._count._all, at: b._max.createdAt })),
      pendingClaims,
    });
  }),
);

/** Prints a new sheet of blank tags: numbered after the last tag ever made. */
tagsRouter.post(
  '/generate',
  ah(async (req, res) => {
    const d = parse(qrTagGenerateSchema, req.body);
    const tags = await prisma.$transaction(async (tx) => {
      const last = await tx.qrTag.findFirst({ orderBy: { code: 'desc' }, select: { code: true } });
      const start = (last ? Number(last.code.slice(3)) : 0) + 1;
      if (start + d.count - 1 > 999999) throw badRequest('The tag numbers are used up (QT-999999).');
      const batch = d.batch ?? `Printed ${new Date().toISOString().slice(0, 10)} (${qrTagCode(start)})`;
      const codes = Array.from({ length: d.count }, (_, i) => qrTagCode(start + i));
      await tx.qrTag.createMany({
        data: codes.map((code) => ({ code, status: 'AVAILABLE', batch, createdBy: req.user?.name })),
      });
      await logActivity(
        'qrTag',
        0,
        'printed',
        `${d.count} blank QR tag(s): ${codes[0]} to ${codes.at(-1)}`,
        req.user?.name,
        tx,
      );
      return tx.qrTag.findMany({ where: { code: { in: codes } }, orderBy: { code: 'asc' } });
    });
    res.status(201).json({
      count: tags.length,
      first: tags[0]?.code,
      last: tags.at(-1)?.code,
      ids: tags.map((t) => t.id),
      batch: tags[0]?.batch,
    });
  }),
);

/** A blank tag lost or damaged before use, or a tag that fell off an animal. */
tagsRouter.post(
  '/:id/void',
  ah(async (req, res) => {
    const d = parse(qrTagVoidSchema, req.body);
    const tag = await prisma.qrTag.findUnique({ where: { id: idParam(req) } });
    if (!tag) throw notFound('QR tag');
    if (tag.status === 'VOID') throw badRequest(`${tag.code} is already voided.`);
    await prisma.$transaction(async (tx) => {
      await tx.qrTag.update({ where: { id: tag.id }, data: { status: 'VOID', voidReason: d.reason } });
      // A tag that fell off: the animal keeps its Animal ID (reprint its tag from the animal page).
      if (tag.animalId)
        await tx.animal.updateMany({ where: { id: tag.animalId, earTag: tag.code }, data: { earTag: null } });
      await logActivity('qrTag', tag.id, 'voided', d.reason, req.user?.name, tx);
    });
    res.json({ ok: true });
  }),
);

/**
 * Labels to print: blank tags (ids or batch), animals (ids or a whole farm), or an owner's card.
 * Each label has the code put in the QR, a title and up to three short lines.
 */
tagsRouter.get(
  '/labels',
  ah(async (req, res) => {
    const list = (k: string) =>
      String(req.query[k] ?? '')
        .split(',')
        .map(Number)
        .filter((n) => n > 0);
    const tagIds = list('tagIds');
    const animalIds = list('animalIds');
    const batch = qstr(req.query.batch);
    const farmId = Number(req.query.farmId) || 0;
    const ownerId = Number(req.query.ownerId) || 0;
    const supplyIds = list('supplyIds');
    const labels: {
      kind: 'tag' | 'animal' | 'owner' | 'supply';
      code: string;
      title: string;
      lines: string[];
    }[] = [];
    if (supplyIds.length) {
      const items = await prisma.supplyItem.findMany({
        where: { id: { in: supplyIds } },
        orderBy: { code: 'asc' },
      });
      for (const it of items)
        labels.push({
          kind: 'supply',
          code: it.code,
          title: it.name,
          lines: [`Counted in ${it.unit}`, 'Scan to receive or issue'],
        });
    }

    if (tagIds.length || batch) {
      const tags = await prisma.qrTag.findMany({
        where: tagIds.length ? { id: { in: tagIds } } : { batch },
        orderBy: { code: 'asc' },
      });
      for (const t of tags)
        labels.push({
          kind: 'tag',
          code: t.code,
          title: t.code,
          lines: ['Naga City Veterinary Office', 'Livestock ear tag'],
        });
    }
    if (animalIds.length || farmId) {
      const animals = await prisma.animal.findMany({
        where: animalIds.length
          ? { id: { in: animalIds } }
          : { group: { farmId }, status: { in: ['ACTIVE', 'MISSING'] } },
        include: { group: { include: { farm: { include: { owner: true } } } } },
        orderBy: { id: 'asc' },
      });
      for (const a of animals) {
        const farm = a.group.farm;
        labels.push({
          kind: 'animal',
          code: a.earTag && isQrTagCode(a.earTag) ? a.earTag : a.code,
          title: a.code,
          lines: [
            `${a.species} · ${a.sex}${a.breed ? ` · ${a.breed}` : ''}`,
            farm.owner.fullName,
            `${farm.name}, ${farm.barangay}`,
          ],
        });
      }
    }
    if (ownerId) {
      const o = await prisma.owner.findUnique({
        where: { id: ownerId },
        include: { farms: { where: { archived: false } } },
      });
      if (!o) throw notFound('Owner');
      labels.push({
        kind: 'owner',
        code: o.code,
        title: o.fullName,
        lines: [
          `Owner No. ${o.code}`,
          `${o.barangay}, Naga City`,
          `${o.farms.length} farm${o.farms.length === 1 ? '' : 's'}${o.contact ? ` · ${o.contact}` : ''}`,
        ],
      });
    }
    res.json(labels);
  }),
);

/* ---------------- animals owners registered in the app ---------------- */

export function serializeClaim(
  c: any,
  extra: { ownerName?: string; farmName?: string; barangay?: string; animalCode?: string | null } = {},
) {
  return {
    id: c.id,
    code: c.code,
    ownerId: c.ownerId,
    farmId: c.farmId,
    tagCode: c.tagCode,
    species: c.species,
    sex: c.sex,
    breed: c.breed,
    estimatedAge: c.estimatedAge,
    markings: c.markings,
    photoKeys: (c.photoKeys as string[] | null) ?? [],
    status: c.status,
    statusLabel: CLAIM_STATUS_LABELS[c.status as ClaimStatus] ?? c.status,
    reason: c.reason,
    animalId: c.animalId,
    reviewedBy: c.reviewedBy,
    reviewedAt: c.reviewedAt,
    createdAt: c.createdAt,
    ...extra,
  };
}

tagsRouter.get(
  '/claims',
  ah(async (req, res) => {
    const status = qstr(req.query.status) ?? 'PENDING';
    const claims = await prisma.animalClaim.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
      take: 300,
    });
    const owners = await prisma.owner.findMany({
      where: { id: { in: claims.map((c) => c.ownerId) } },
      select: { id: true, fullName: true, contact: true },
    });
    const farms = await prisma.farm.findMany({
      where: { id: { in: claims.map((c) => c.farmId) } },
      include: {
        groups: {
          where: { archived: false },
          include: { _count: { select: { animals: { where: { status: 'ACTIVE' } } } } },
        },
      },
    });
    const animals = await prisma.animal.findMany({
      where: { id: { in: claims.map((c) => c.animalId).filter((x): x is number => !!x) } },
      select: { id: true, code: true },
    });
    const oBy = new Map(owners.map((o) => [o.id, o]));
    const fBy = new Map(farms.map((f) => [f.id, f]));
    const aBy = new Map(animals.map((a) => [a.id, a.code]));
    res.json(
      claims.map((c) => {
        const f = fBy.get(c.farmId);
        return {
          ...serializeClaim(c, {
            ownerName: oBy.get(c.ownerId)?.fullName,
            farmName: f?.name,
            barangay: f?.barangay,
            animalCode: c.animalId ? (aBy.get(c.animalId) ?? null) : null,
          }),
          ownerContact: oBy.get(c.ownerId)?.contact ?? null,
          groups: (f?.groups ?? [])
            .filter((g) => g.species === c.species)
            .map((g) => ({
              id: g.id,
              code: g.code,
              count: g.count,
              tagged: g._count.animals,
              breed: g.breed,
            })),
        };
      }),
    );
  }),
);

/** Registers the animal: the tag becomes its ear tag, counted in a herd of that species on the farm. */
tagsRouter.post(
  '/claims/:id/approve',
  ah(async (req, res) => {
    const d = parse(claimApproveSchema, req.body);
    const by = req.user?.name;
    const claim = await prisma.animalClaim.findUnique({ where: { id: idParam(req) } });
    if (!claim) throw notFound('Registration');
    if (claim.status !== 'PENDING')
      throw badRequest(`${claim.code} was already ${claim.status.toLowerCase()}.`);
    const animal = await prisma.$transaction(async (tx) => {
      const tag = await tx.qrTag.findUnique({ where: { code: claim.tagCode } });
      if (!tag || tag.status !== 'AVAILABLE')
        throw badRequest(
          `Tag ${claim.tagCode} is no longer blank (${tag ? tag.status.toLowerCase() : 'not found'}). Reject this registration and ask the owner to use another tag.`,
        );
      const farm = await tx.farm.findUnique({ where: { id: claim.farmId } });
      if (!farm || farm.archived) throw badRequest('The farm is no longer active.');
      let group = d.groupId
        ? await tx.populationGroup.findUnique({
            where: { id: d.groupId },
            include: { _count: { select: { animals: { where: { status: 'ACTIVE' } } } } },
          })
        : null;
      if (
        d.groupId &&
        (!group || group.farmId !== farm.id || group.archived || group.species !== claim.species)
      )
        throw badRequest('Validation failed', {
          fieldErrors: { groupId: [`Pick a ${claim.species.toLowerCase()} herd on ${farm.name}`] },
        });
      if (!group) {
        const groups = await tx.populationGroup.findMany({
          where: { farmId: farm.id, species: claim.species, archived: false },
          include: { _count: { select: { animals: { where: { status: 'ACTIVE' } } } } },
          orderBy: { id: 'asc' },
        });
        // A herd with an untagged head left first (the animal is already counted there).
        group = groups.find((g) => g._count.animals < g.count) ?? groups[0] ?? null;
      }
      let groupId: number;
      if (!group) {
        const g = await createGroup(
          tx,
          farm,
          claim.species,
          1,
          by ?? null,
          `Registered by the owner in the app (${claim.code})`,
        );
        groupId = g.id;
      } else {
        groupId = group.id;
        // Every head in the herd is already tagged: this animal is a new one, so the count goes up.
        if (group._count.animals >= group.count)
          await adjustGroupCount(tx, group.id, 1, `New animal registered by the owner (${claim.code})`, by);
      }
      const letter = SPECIES_ID_LETTER[claim.species as Species] ?? 'X';
      const created = await tx.animal.create({
        data: {
          code: tempCode(),
          lastSeenAt: new Date(),
          earTag: claim.tagCode,
          groupId,
          species: claim.species,
          breed: claim.breed,
          sex: claim.sex,
          estimatedAge: claim.estimatedAge,
          markings: claim.markings,
          health: 'Healthy',
          photoKeys: (claim.photoKeys as string[] | null) ?? [],
          remarks: `Registered by the owner in the app (${claim.code})`,
        },
      });
      const a = await tx.animal.update({
        where: { id: created.id },
        data: { code: displayCode(`NC-${letter}`, created.id) },
      });
      await bindQrTag(tx, claim.tagCode, a.id, by);
      await tx.animalClaim.update({
        where: { id: claim.id },
        data: { status: 'APPROVED', animalId: a.id, reviewedBy: by ?? null, reviewedAt: new Date() },
      });
      await logActivity(
        'animal',
        a.id,
        'registered',
        `Registered from the owner app (${claim.code}, tag ${claim.tagCode})`,
        by,
        tx,
      );
      await notifyOwner(
        claim.ownerId,
        {
          type: 'REGISTRATION',
          title: `Your ${claim.species.toLowerCase()} is registered`,
          body: `Tag ${claim.tagCode} is now ${a.code}. You can see it in My Livestock.`,
          link: '/app/livestock',
          refKey: `claim-${claim.id}-approved`,
        },
        tx,
      );
      return a;
    });
    res.json({ ok: true, animalId: animal.id, animalCode: animal.code });
  }),
);

tagsRouter.post(
  '/claims/:id/reject',
  ah(async (req, res) => {
    const d = parse(claimRejectSchema, req.body);
    const claim = await prisma.animalClaim.findUnique({ where: { id: idParam(req) } });
    if (!claim) throw notFound('Registration');
    if (claim.status !== 'PENDING')
      throw badRequest(`${claim.code} was already ${claim.status.toLowerCase()}.`);
    await prisma.animalClaim.update({
      where: { id: claim.id },
      data: {
        status: 'REJECTED',
        reason: d.reason,
        reviewedBy: req.user?.name ?? null,
        reviewedAt: new Date(),
      },
    });
    await logActivity('animalClaim', claim.id, 'rejected', d.reason, req.user?.name);
    await notifyOwner(claim.ownerId, {
      type: 'REGISTRATION',
      title: `Animal registration ${claim.code} not approved`,
      body: d.reason,
      link: '/app/livestock',
      refKey: `claim-${claim.id}-rejected`,
    });
    res.json({ ok: true });
  }),
);
