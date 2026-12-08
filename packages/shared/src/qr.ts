import { z } from 'zod';
import { optText, reqText } from './schemas';
import { isQrTagCode } from './scan';
export * from './scan';

/**
 * QR codes. A printed QR holds a link (https://<site>/s/<code>), so any phone camera opens the
 * system; the scanner inside the system reads the code at the end of the link.
 *   - an animal:        its Animal ID (NC-C-0001) or its QR ear tag (QT-000001)
 *   - an owner:         the owner number (OWN-0001)
 *   - a blank QR tag:   a QT- number printed before the animal is registered
 */
export const QR_TAG_STATUSES = ['AVAILABLE', 'USED', 'VOID'] as const;
export type QrTagStatus = (typeof QR_TAG_STATUSES)[number];
export const QR_TAG_STATUS_LABELS: Record<QrTagStatus, string> = {
  AVAILABLE: 'Blank (not yet on an animal)',
  USED: 'On an animal',
  VOID: 'Voided (lost, damaged or replaced)',
};

/** Print a sheet of new blank QR tags. */
export const qrTagGenerateSchema = z.object({
  count: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z
      .number({ required_error: 'Enter how many tags', invalid_type_error: 'Must be a number' })
      .int('Must be a whole number')
      .min(1, 'At least 1 tag')
      .max(500, 'At most 500 tags at a time'),
  ),
  batch: optText(60),
});
export const qrTagVoidSchema = z.object({ reason: reqText(200, 'Enter the reason') });

/* ---------- owner claims a blank tag in the app ---------- */

export const CLAIM_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  PENDING: 'Waiting for the office',
  APPROVED: 'Registered',
  REJECTED: 'Not approved',
  CANCELLED: 'Cancelled',
};

const id = (msg: string) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z.number({ required_error: msg, invalid_type_error: msg }).int().positive(msg),
  );

export const animalClaimSchema = z.object({
  tagCode: reqText(20, 'Scan the QR tag').refine(isQrTagCode, 'This is not a City Veterinary Office QR tag'),
  farmId: id('Select the farm'),
  species: reqText(40, 'Select the kind of animal'),
  sex: z.enum(['Female', 'Male'], { required_error: 'Select the sex', invalid_type_error: 'Select the sex' }),
  breed: optText(80),
  estimatedAge: optText(40),
  markings: optText(200),
  photoKeys: z.array(z.string().min(1).max(300)).max(3, 'You can attach up to 3 photos').optional(),
});
export type AnimalClaimInput = z.infer<typeof animalClaimSchema>;

/** The herd is picked automatically (one of that species on the farm) unless the office chooses one. */
export const claimApproveSchema = z.object({
  groupId: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z.number().int().positive().optional(),
  ),
});
export const claimRejectSchema = z.object({ reason: reqText(300, 'Tell the owner why') });
