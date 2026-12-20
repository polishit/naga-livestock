import { z } from 'zod';
import { optDate, optText, reqPastDate } from './schemas';

/**
 * RFID chips for livestock follow ISO 11784/11785: a 15-digit number written by the factory.
 * The first 3 digits are a country code (608 = Philippines) or a manufacturer code (900–998).
 */
export const CHIP_KINDS = ['EAR_TAG', 'IMPLANT', 'BOLUS'] as const;
export type ChipKind = (typeof CHIP_KINDS)[number];
export const CHIP_KIND_LABELS: Record<ChipKind, string> = {
  EAR_TAG: 'Ear tag chip',
  IMPLANT: 'Implant (injected)',
  BOLUS: 'Rumen bolus',
};

/** AVAILABLE: in stock (new, or returned and ready to reuse). IN_USE: on an animal. */
export const CHIP_STATUSES = ['AVAILABLE', 'IN_USE', 'DAMAGED', 'LOST'] as const;
export type ChipStatus = (typeof CHIP_STATUSES)[number];
export const CHIP_STATUS_LABELS: Record<ChipStatus, string> = {
  AVAILABLE: 'Available',
  IN_USE: 'In use',
  DAMAGED: 'Damaged',
  LOST: 'Lost',
};

/** Why a chip came off an animal. */
export const CHIP_REMOVE_REASONS = [
  'DIED',
  'SLAUGHTERED',
  'TAG_FELL_OFF',
  'NOT_WORKING',
  'WRONG_ANIMAL',
  'OTHER',
] as const;
export type ChipRemoveReason = (typeof CHIP_REMOVE_REASONS)[number];
export const CHIP_REMOVE_REASON_LABELS: Record<ChipRemoveReason, string> = {
  DIED: 'Animal died',
  SLAUGHTERED: 'Animal slaughtered',
  TAG_FELL_OFF: 'Tag fell off or was lost',
  NOT_WORKING: 'Chip stopped working',
  WRONG_ANIMAL: 'Put on the wrong animal',
  OTHER: 'Other reason',
};

/** What happens to the chip once it is off the animal. */
export const CHIP_AFTER = ['REUSE', 'DAMAGED', 'LOST'] as const;
export type ChipAfter = (typeof CHIP_AFTER)[number];
export const CHIP_AFTER_LABELS: Record<ChipAfter, string> = {
  REUSE: 'Returned — clean it and reuse it',
  DAMAGED: 'Damaged — do not reuse',
  LOST: 'Not recovered (lost)',
};

export const PH_COUNTRY_CODE = '608';

/**
 * Cleans what a reader typed (spaces, dots, dashes, an "FDX-B:" label…) down to the 15 digits.
 * Returns null when it is not a 15-digit chip number.
 */
export function normalizeChip(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  return /^\d{15}$/.test(digits) ? digits : null;
}

/** "608000012345678" → "608 000012345678" (country or maker code, then the animal number). */
export function fmtChip(n: string | null | undefined): string {
  if (!n) return '';
  return n.length === 15 ? `${n.slice(0, 3)} ${n.slice(3)}` : n;
}

/** Problem with a chip number, or null when it is fine. */
export function chipProblem(raw: string, phOnly = false): string | null {
  const n = normalizeChip(raw);
  if (!n) return 'A chip number has 15 digits.';
  if (n.startsWith('000')) return 'The first 3 digits must be a country or manufacturer code.';
  if (phOnly && n.slice(0, 3) !== PH_COUNTRY_CODE)
    return 'Only Philippine chip numbers (starting with 608) are accepted. You can change this in Settings.';
  return null;
}

const chipNumber = z.string({ required_error: 'Scan or type the chip number' }).transform((v, ctx) => {
  const n = normalizeChip(v);
  if (!n) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A chip number has 15 digits.' });
    return z.NEVER;
  }
  return n;
});

/** Put a chip on an animal (a new chip, or one from stock). */
export const chipAttachSchema = z.object({
  number: chipNumber,
  kind: z.enum(CHIP_KINDS).default('EAR_TAG'),
  date: reqPastDate(),
  remarks: optText(300),
});
export type ChipAttachInput = z.infer<typeof chipAttachSchema>;

/** Take a chip off an animal. */
export const chipRemoveSchema = z.object({
  reason: z.enum(CHIP_REMOVE_REASONS, { required_error: 'Choose why the chip is removed' }),
  after: z.enum(CHIP_AFTER, { required_error: 'Choose what happens to the chip' }),
  date: reqPastDate(),
  remarks: optText(300),
});
export type ChipRemoveInput = z.infer<typeof chipRemoveSchema>;

/** Chips received from the supplier: one per line, or a first number and how many follow. */
export const chipReceiveSchema = z
  .object({
    numbers: z.array(z.string()).max(2000).default([]),
    first: optText(30),
    count: z.preprocess(
      (v) => (v === '' || v == null ? undefined : v),
      z.coerce.number().int().min(1, 'At least 1').max(2000, 'At most 2,000 at a time').optional(),
    ),
    kind: z.enum(CHIP_KINDS).default('EAR_TAG'),
    batch: optText(60),
    receivedAt: reqPastDate(),
    remarks: optText(300),
  })
  .refine((d) => d.numbers.length > 0 || (d.first && d.count), {
    message: 'Enter the chip numbers, or the first number and how many',
    path: ['numbers'],
  });
export type ChipReceiveInput = z.infer<typeof chipReceiveSchema>;

/** Change a chip that is not on an animal (mark damaged or lost, or back to available). */
export const chipUpdateSchema = z.object({
  status: z.enum(['AVAILABLE', 'DAMAGED', 'LOST']).optional(),
  kind: z.enum(CHIP_KINDS).optional(),
  batch: optText(60),
  remarks: optText(300),
  date: optDate,
});
export type ChipUpdateInput = z.infer<typeof chipUpdateSchema>;

/**
 * Regular non-working holidays in the Philippines (fixed dates) and Naga City's own, skipped when
 * suggesting a service date. Holy Week and other moving holidays are added each year in Settings.
 */
export const FIXED_HOLIDAYS: Record<string, string> = {
  '01-01': "New Year's Day",
  '04-09': 'Araw ng Kagitingan',
  '05-01': 'Labor Day',
  '06-12': 'Independence Day',
  '06-18': 'Naga City Charter Day',
  '08-21': 'Ninoy Aquino Day',
  '11-01': "All Saints' Day",
  '11-30': 'Bonifacio Day',
  '12-08': 'Feast of the Immaculate Conception',
  '12-24': 'Christmas Eve',
  '12-25': 'Christmas Day',
  '12-30': 'Rizal Day',
  '12-31': 'Last Day of the Year',
};

/**
 * Why a day is usually a day off ("a Sunday", "Christmas Day"), or null for a working day.
 * Used to warn (not block) when staff pick such a day.
 */
export function dayOffReason(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const holiday = FIXED_HOLIDAYS[date.slice(5)];
  if (holiday) return holiday;
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dow === 0 ? 'a Sunday' : dow === 6 ? 'a Saturday' : null;
}

/** One suggested date for a service, with the reasons it was picked. */
export interface DateSuggestion {
  date: string;
  reasons: string[];
  /** Visits and activities already on that day. */
  load: number;
  capacity: number;
}

/** Scan & Serve: one service for every scanned animal. */
export const serveBatchSchema = z.object({
  animalIds: z.array(z.coerce.number().int().positive()).min(1, 'Scan at least one animal').max(500),
});
