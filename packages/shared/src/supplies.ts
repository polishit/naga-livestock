import { z } from 'zod';
import { SERVICE_TYPES } from './constants';
import { optDate, optText, reqPastDate, reqText } from './schemas';

/** Logistics: supplies in stock, deliveries, stock changes, forecast and manpower. */
export const SUPPLY_CATEGORIES = [
  'VACCINE',
  'DEWORMER',
  'MEDICINE',
  'VITAMIN',
  'SEMEN',
  'CONSUMABLE',
  'OTHER',
] as const;
export type SupplyCategory = (typeof SUPPLY_CATEGORIES)[number];
export const SUPPLY_CATEGORY_LABELS: Record<SupplyCategory, string> = {
  VACCINE: 'Vaccine',
  DEWORMER: 'Dewormer',
  MEDICINE: 'Medicine',
  VITAMIN: 'Vitamins',
  SEMEN: 'Semen (AI)',
  CONSUMABLE: 'Syringes, gloves and other consumables',
  OTHER: 'Other',
};
export const SUPPLY_UNITS = [
  'dose',
  'ml',
  'vial',
  'bottle',
  'tablet',
  'sachet',
  'piece',
  'box',
  'straw',
] as const;

/** Stock changes staff can record by hand (receiving and service use have their own forms). */
export const SUPPLY_ADJUST_TYPES = ['EXPIRED', 'DAMAGED', 'USE', 'COUNT'] as const;
export type SupplyAdjustType = (typeof SUPPLY_ADJUST_TYPES)[number];
export const SUPPLY_MOVEMENT_LABELS: Record<string, string> = {
  RECEIVE: 'Received',
  USE: 'Used',
  RETURN: 'Returned (service voided or changed)',
  EXPIRED: 'Expired, thrown away',
  DAMAGED: 'Damaged or spoiled',
  COUNT: 'Stock count correction',
  ISSUE: 'Issued (released from the storeroom)',
  UNUSED_BACK: 'Returned unused',
};

const positive = (msg: string) =>
  z.coerce.number({ invalid_type_error: msg }).positive(msg).max(1_000_000, 'Too large');

export const supplyItemSchema = z.object({
  name: reqText(120, 'Enter the name'),
  category: z.enum(SUPPLY_CATEGORIES, { errorMap: () => ({ message: 'Choose the kind of supply' }) }),
  unit: reqText(20, 'Choose the unit'),
  perHead: positive('Enter how much is used per head').default(1),
  serviceType: z.preprocess((v) => (v === '' ? undefined : v), z.enum(SERVICE_TYPES).optional()),
  productName: optText(120),
  reorderLevel: z.coerce.number().int().min(0, 'Cannot be negative').max(1_000_000).default(0),
  remarks: optText(300),
});
export type SupplyItemInput = z.infer<typeof supplyItemSchema>;

export const supplyReceiveSchema = z.object({
  quantity: positive('Enter the quantity received'),
  lotNo: optText(60),
  expiry: optDate,
  receivedAt: reqPastDate(),
  source: optText(120),
});
export type SupplyReceiveInput = z.infer<typeof supplyReceiveSchema>;

export const supplyAdjustSchema = z
  .object({
    type: z.enum(SUPPLY_ADJUST_TYPES, { errorMap: () => ({ message: 'Choose what happened' }) }),
    /** For EXPIRED, DAMAGED, USE: how much left the stock. For COUNT: the actual count now. */
    quantity: z.coerce
      .number({ invalid_type_error: 'Enter the quantity' })
      .min(0, 'Cannot be negative')
      .max(1_000_000),
    lotId: z.preprocess(
      (v) => (v === '' || v == null ? undefined : v),
      z.coerce.number().int().positive().optional(),
    ),
    date: reqPastDate(),
    note: optText(300),
  })
  .refine((d) => d.type === 'COUNT' || d.quantity > 0, { path: ['quantity'], message: 'Enter the quantity' })
  .refine((d) => d.type !== 'COUNT' || d.lotId, { path: ['lotId'], message: 'Choose the lot you counted' });
export type SupplyAdjustInput = z.infer<typeof supplyAdjustSchema>;

/* ---------------- issuing supplies to an activity, a barangay or a team ---------------- */

export const ISSUE_TO = ['ACTIVITY', 'BARANGAY', 'TEAM'] as const;
export type IssueTo = (typeof ISSUE_TO)[number];
export const ISSUE_TO_LABELS: Record<IssueTo, string> = {
  ACTIVITY: 'A vaccination or deworming activity',
  BARANGAY: 'A barangay (e.g. barangay health worker)',
  TEAM: 'A field team or staff member',
};
const optId = z.preprocess(
  (v) => (v === '' || v == null ? undefined : Number(v)),
  z.number().int().positive().optional(),
);

/** Release stock from the storeroom (oldest expiry first) to an activity, a barangay or a team. */
export const supplyIssueSchema = z
  .object({
    quantity: positive('Enter the quantity'),
    date: reqPastDate(),
    toKind: z.enum(ISSUE_TO, { errorMap: () => ({ message: 'Choose who receives it' }) }),
    activityId: optId,
    barangay: optText(60),
    team: optText(120),
    note: optText(300),
  })
  .refine((d) => d.toKind !== 'ACTIVITY' || !!d.activityId, {
    path: ['activityId'],
    message: 'Choose the activity',
  })
  .refine((d) => d.toKind !== 'BARANGAY' || !!d.barangay, {
    path: ['barangay'],
    message: 'Choose the barangay',
  })
  .refine((d) => d.toKind !== 'TEAM' || !!d.team, {
    path: ['team'],
    message: 'Enter the team or staff name',
  });
export type SupplyIssueInput = z.infer<typeof supplyIssueSchema>;

/** Unused stock brought back from where it was issued. */
export const supplyReturnSchema = z.object({
  issuedTo: reqText(160, 'Choose where it was issued'),
  quantity: positive('Enter the quantity'),
  date: reqPastDate(),
  note: optText(300),
});

/** The resources planned for an activity: staff, supplies and equipment. */
export const activityPlanSchema = z.object({
  staff: z.array(z.string().trim().min(1).max(120)).max(30, 'At most 30 staff').default([]),
  supplies: z
    .array(
      z.object({
        itemId: z.coerce.number().int().positive('Choose the supply'),
        quantity: positive('Enter the quantity'),
      }),
    )
    .max(20)
    .default([]),
  equipment: optText(500),
});
export type ActivityPlanInput = z.infer<typeof activityPlanSchema>;

/* ---------------- Missing and found livestock ---------------- */

export const MISSING_STATUSES = ['MISSING', 'FOUND', 'CLOSED'] as const;
export type MissingStatus = (typeof MISSING_STATUSES)[number];
export const MISSING_STATUS_LABELS: Record<MissingStatus, string> = {
  MISSING: 'Still missing',
  FOUND: 'Found',
  CLOSED: 'Closed (not found)',
};

/** A missing animal (from the owner app or the office). */
export const missingReportSchema = z.object({
  ownerId: z.coerce.number().int().positive().optional(),
  farmId: z.coerce.number({ invalid_type_error: 'Select the farm' }).int().positive('Select the farm'),
  animalId: z.preprocess(
    (v) => (v === '' || v == null ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  species: reqText(40, 'Select the livestock'),
  heads: z.coerce.number().int().min(1, 'At least 1').max(500).default(1),
  description: optText(500),
  lastSeenAt: reqPastDate(),
  lastSeenPlace: reqText(200, 'Where was it last seen?'),
  photoKeys: z.array(z.string()).max(6).optional(),
});
export type MissingReportInput = z.infer<typeof missingReportSchema>;

export const missingUpdateSchema = z
  .object({
    status: z.enum(['FOUND', 'CLOSED']),
    date: reqPastDate(),
    note: optText(300),
    strayId: z.preprocess(
      (v) => (v === '' || v == null ? undefined : v),
      z.coerce.number().int().positive().optional(),
    ),
  })
  .refine((d) => d.status !== 'CLOSED' || !!d.note, { path: ['note'], message: 'Give the reason' });
