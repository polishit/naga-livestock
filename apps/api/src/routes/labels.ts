import { Router } from 'express';
import { prisma } from '../db';
import { ah, notFound } from '../lib/http';

/** Printed labels with a QR code: an animal's record, an owner's card, a supply item. */
export const labelsRouter = Router();

/**
 * Labels to print: animals (ids or a whole farm), an owner's card, or supply items.
 * Each label has the code put in the QR, a title and up to three short lines.
 */
labelsRouter.get(
  '/',
  ah(async (req, res) => {
    const list = (k: string) =>
      String(req.query[k] ?? '')
        .split(',')
        .map(Number)
        .filter((n) => n > 0);
    const animalIds = list('animalIds');
    const farmId = Number(req.query.farmId) || 0;
    const ownerId = Number(req.query.ownerId) || 0;
    const supplyIds = list('supplyIds');
    const labels: {
      kind: 'animal' | 'owner' | 'supply';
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
          code: a.code,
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
