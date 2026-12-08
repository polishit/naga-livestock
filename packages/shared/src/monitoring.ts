import { z } from 'zod';
import { optText } from './schemas';

/**
 * Scan log: every scan of a tag, chip or owner card is kept with who, when and (when the phone
 * allows) where, and why it was scanned.
 */
export const SCAN_PURPOSES = ['LOOKUP', 'SERVICE', 'AUDIT', 'CHECKPOINT', 'FOUND'] as const;
export type ScanPurpose = (typeof SCAN_PURPOSES)[number];
export const SCAN_PURPOSE_LABELS: Record<ScanPurpose, string> = {
  LOOKUP: 'Looked up',
  SERVICE: 'Service',
  AUDIT: 'Field audit',
  CHECKPOINT: 'Checkpoint / slaughterhouse',
  FOUND: 'Found animal',
};

const optNum = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z.number().min(min).max(max).optional(),
  );
/** Where and why a scan was made (sent with every scan; all optional). */
export const scanContextSchema = z.object({
  purpose: z.enum(SCAN_PURPOSES).default('LOOKUP'),
  place: optText(120),
  lat: optNum(-90, 90),
  lng: optNum(-180, 180),
});
export type ScanContext = z.infer<typeof scanContextSchema>;

/* ---------- field audit: scan every tagged animal on a farm ---------- */

export const auditStartSchema = z.object({
  farmId: z.preprocess(
    (v) => (v === '' || v == null ? undefined : Number(v)),
    z
      .number({ required_error: 'Select the farm', invalid_type_error: 'Select the farm' })
      .int()
      .positive('Select the farm'),
  ),
});
export const auditScanSchema = scanContextSchema.omit({ purpose: true }).extend({
  q: z.string().trim().min(1, 'Scan or type the tag').max(200),
});
export const auditFinishSchema = z.object({
  note: optText(500),
  /** Animals not found that are reported missing now. */
  reportMissing: z.array(z.coerce.number().int().positive()).max(500).default([]),
});
