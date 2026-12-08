import { z } from 'zod';
import { SERVICE_TYPES, SPECIES } from './constants';
import { optText, reqText } from './schemas';

/**
 * The Service Catalog: the services the office offers, with what the owner must prepare, the fee,
 * the animals it is for and the supplies it uses. A service is shown to owners as "Available" or
 * "Temporarily unavailable" (switched off by the office, or its supplies ran out).
 */
export const offeringSchema = z.object({
  name: reqText(100, 'Enter the name of the service'),
  serviceType: z.enum(SERVICE_TYPES, { errorMap: () => ({ message: 'Select the kind of service' }) }),
  description: optText(500),
  requirements: optText(800),
  fee: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? 0 : Number(v)),
    z
      .number({ invalid_type_error: 'Enter the fee in pesos (0 if free)' })
      .min(0, 'The fee cannot be negative')
      .max(100000, 'The fee is too high'),
  ),
  species: z.preprocess(
    (v) => (v == null || v === '' ? [] : v),
    z.array(z.enum(SPECIES)).max(SPECIES.length),
  ),
  supplyItemIds: z.preprocess(
    (v) => (v == null || v === '' ? [] : v),
    z.array(z.coerce.number().int().positive()).max(20),
  ),
  ownerCanRequest: z.boolean().default(true),
  available: z.boolean().default(true),
  unavailableReason: optText(200),
  sortOrder: z.preprocess((v) => (v === '' || v == null ? 0 : Number(v)), z.number().int().min(0).max(999)),
});
export const offeringUpdateSchema = offeringSchema.partial().extend({ archived: z.boolean().optional() });
export type OfferingInput = z.infer<typeof offeringSchema>;

export const fmtFee = (fee: number) =>
  fee > 0 ? `₱${fee.toLocaleString('en-PH', { maximumFractionDigits: 2 })}` : 'Free';

/** Quick picks for the findings/remarks of a service record. */
export const FINDING_PRESETS: Record<string, readonly string[]> = {
  DEWORMING: ['No problems seen', 'Thin / poor body condition', 'Diarrhea seen', 'Worms seen in feces'],
  VACCINATION: [
    'No problems seen',
    'Some animals not vaccinated (sick or pregnant)',
    'Owner advised on next dose',
  ],
  CHECKUP: [
    'Healthy, no problems found',
    'Fever',
    'Wound treated',
    'Skin problem',
    'Lameness',
    'Poor appetite',
  ],
  PREGNANCY_DIAGNOSIS: ['Owner advised on feeding', 'Recheck advised'],
  INSEMINATION: ['In heat, inseminated', 'Repeat breeder', 'Recheck for pregnancy advised'],
  TREATMENT: ['Wound cleaned and treated', 'Antibiotic given', 'Vitamins given', 'Follow-up visit advised'],
  OTHER: ['No problems seen', 'Follow-up visit advised'],
};
/** "Next in…" quick picks for the next schedule (days after the service date). */
export const NEXT_DATE_PRESETS: { label: string; days: number }[] = [
  { label: '2 weeks', days: 14 },
  { label: '1 month', days: 30 },
  { label: '3 months', days: 91 },
  { label: '6 months', days: 182 },
  { label: '1 year', days: 365 },
];

/** A YYYY-MM-DD date plus some days (calendar days, no time zone shift). */
export function plusDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Days between two YYYY-MM-DD dates. */
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
