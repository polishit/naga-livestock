import { z } from 'zod';
import { scanCode } from './scan';
import {
  ANIMAL_STATUSES,
  BARANGAYS,
  FARM_TYPES,
  LAB_RESULTS,
  MAX_PHOTOS,
  OWNER_STATUSES,
  PCIC_STATUSES,
  RESPONSE_TYPES,
  STAFF_ROLES,
  USER_STATUSES,
  SPECIES,
  STRAY_STATUSES,
  TRANSFER_TYPES,
  CASE_OUTCOMES,
  INVESTIGATION_VISIT_TYPES,
  RESPONSE_STATUSES,
  RESPONSE_TYPES_WITH_END,
  VACCINATION_TARGETS,
  RECORD_SOURCES,
  SERVICE_TYPES,
  VISIT_PURPOSES,
  VISIT_FINDINGS,
  ANIMAL_PURPOSES,
  ANIMAL_CONDITIONS,
  CLINICAL_SIGNS,
  LAB_PURPOSES,
  PCIC_APPLICATION_TYPES,
  PD_RESULTS,
  RESULT_RECEIVED_VIA,
} from './constants';
import { isoDate, isoMonth } from './format';

/* ---------- helpers: form inputs arrive as strings, JSON may contain null ---------- */

const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);

/** Optional trimmed text; blank becomes undefined. */
export const optText = (max = 500) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? undefined : v.trim()) : blankToUndefined(v)),
    z.string().max(max).optional(),
  );

/** Required trimmed text. */
export const reqText = (max = 200, msg = 'Required') =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() : v),
    z.string({ required_error: msg }).min(1, msg).max(max),
  );

/** Integer coerced from string. */
export const intField = (min = 0, msg?: string, max = 1_000_000) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z
      .number({ required_error: msg ?? 'Required', invalid_type_error: 'Must be a number' })
      .int('Must be a whole number')
      .min(min, `Must be at least ${min}`)
      .max(max, `Must be ${max.toLocaleString()} or less`),
  );

export const optInt = (min = 0, max = 1_000_000) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z
      .number({ invalid_type_error: 'Must be a number' })
      .int('Must be a whole number')
      .min(min, `Must be at least ${min}`)
      .max(max, `Must be ${max.toLocaleString()} or less`)
      .optional(),
  );

/** Optional number that may be explicitly cleared with null. */
export const nullableNumber = (min?: number, max?: number) =>
  z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v === null ? null : Number(v)),
    (() => {
      let n = z.number({ invalid_type_error: 'Must be a number' });
      if (min !== undefined) n = n.min(min);
      if (max !== undefined) n = n.max(max);
      return n.nullable().optional();
    })(),
  );

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export const optDate = z.preprocess(blankToUndefined, z.string().regex(DATE_RE, 'Use YYYY-MM-DD').optional());
export const reqDate = z.string({ required_error: 'Required' }).regex(DATE_RE, 'Use YYYY-MM-DD');

/** Earliest date accepted anywhere (catches typos such as 0202-05-01). */
export const MIN_DATE = '2000-01-01';
/** Earliest date of birth accepted for an animal. */
export const MIN_DOB = '1990-01-01';

const validDay = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const notFuture = (s: string) => s <= isoDate();

/** Optional date that must be a real calendar day, not before `min` and not after today. */
export const pastDate = (min = MIN_DATE) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(DATE_RE, 'Use YYYY-MM-DD')
      .refine(validDay, 'Enter a valid date')
      .refine((s) => s >= min, `Date cannot be before ${min.slice(0, 4)}`)
      .refine(notFuture, 'Date cannot be in the future')
      .optional(),
  );
/** Required date, real calendar day, not before `min` and not after today. */
export const reqPastDate = (min = MIN_DATE) =>
  z
    .string({ required_error: 'Required' })
    .regex(DATE_RE, 'Use YYYY-MM-DD')
    .refine(validDay, 'Enter a valid date')
    .refine((s) => s >= min, `Date cannot be before ${min.slice(0, 4)}`)
    .refine(notFuture, 'Date cannot be in the future');
/** Optional date that may be in the future (schedules, end dates). */
export const anyDate = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(DATE_RE, 'Use YYYY-MM-DD')
    .refine(validDay, 'Enter a valid date')
    .refine((s) => s >= MIN_DATE, `Date cannot be before ${MIN_DATE.slice(0, 4)}`)
    .optional(),
);
/** Required date that may be in the future. */
export const reqAnyDate = z
  .string({ required_error: 'Required' })
  .regex(DATE_RE, 'Use YYYY-MM-DD')
  .refine(validDay, 'Enter a valid date')
  .refine((s) => s >= MIN_DATE, `Date cannot be before ${MIN_DATE.slice(0, 4)}`);

/** Philippine mobile or landline: digits with optional spaces, dashes, brackets or +63. */
export const PHONE_RE = /^\+?[\d\s()-]{7,20}$/;
const phoneField = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? undefined : v.trim()) : blankToUndefined(v)),
  z
    .string()
    .max(40)
    .refine(
      (s) => PHONE_RE.test(s) && s.replace(/\D/g, '').length >= 7 && s.replace(/\D/g, '').length <= 13,
      'Enter a valid contact number (e.g. 0917-123-4567)',
    )
    .optional(),
);
/** Largest head count accepted in one field (guards against typing errors). */
export const MAX_HEAD = 100000;
export const optDateTime = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/, 'Invalid date/time')
    .optional(),
);
export const monthField = z
  .string({ required_error: 'Required' })
  .regex(MONTH_RE, 'Use YYYY-MM')
  .refine((m) => m >= MIN_DATE.slice(0, 7), `Month cannot be before ${MIN_DATE.slice(0, 4)}`)
  .refine((m) => m <= isoMonth(), 'Cannot use a future month');
export const optMonth = z.preprocess(blankToUndefined, monthField.optional());

const idField = (msg = 'Required') => intField(1, msg);
const optId = z.preprocess(
  (v) => (v === '' || v === null || v === undefined || v === '0' ? undefined : Number(v)),
  z.number().int().positive().optional(),
);

/** Storage keys of uploaded photos (up to MAX_PHOTOS). */
const photoKeys = z
  .array(z.string().min(1).max(300))
  .max(MAX_PHOTOS, `You can attach up to ${MAX_PHOTOS} photos`)
  .optional();

/** An optional choice from a list ("" or null means none). */
const optEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(blankToUndefined, z.enum(values).optional());
const optBool = z.preprocess((v) => v === true || v === 'true' || v === 'on', z.boolean()).default(false);
/** Scanned documents (PDF or image), e.g. a PCIC application or an ownership certificate. */
const fileKeys = z.array(z.string().min(1).max(300)).max(5, 'You can attach up to 5 files').optional();

/* ---------- auth & users ---------- */

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** A new password: at least 8 characters with a letter and a number. */
export const newPassword = z
  .string({ required_error: 'Required' })
  .min(8, 'At least 8 characters')
  .max(100, 'Too long')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Include a letter and a number');

/** The administrator never types a password: the system gives a temporary one to hand over. */
export const userCreateSchema = z.object({
  name: reqText(120),
  email: z.string().trim().email('Enter a valid email'),
  role: z.enum(STAFF_ROLES, { errorMap: () => ({ message: 'Select a role' }) }),
  title: optText(120),
});
export const userUpdateSchema = z.object({
  name: reqText(120).optional(),
  role: z.enum(STAFF_ROLES).optional(),
  title: optText(120),
  status: z.enum(USER_STATUSES).optional(),
});
/** Hand the open cases of one staff member to another (needed before deactivating). */
export const userReassignSchema = z.object({
  toUserId: z.coerce
    .number({ invalid_type_error: 'Select a staff member' })
    .int()
    .positive('Select a staff member'),
});
export const changePasswordSchema = z
  .object({
    current: z.string().min(1, 'Enter your current password'),
    password: newPassword,
    confirm: z.string().min(1, 'Type the new password again'),
  })
  .refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'The two passwords do not match' })
  .refine((d) => d.password !== d.current, {
    path: ['password'],
    message: 'Choose a password different from the current one',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/* ---------- owners ---------- */

export const ownerCreateSchema = z.object({
  fullName: z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v),
    z
      .string({ required_error: 'Required' })
      .min(1, 'Required')
      .min(2, 'Enter the full name')
      .max(150)
      .regex(/^[\p{L}][\p{L} .,'-]*$/u, 'Use letters, spaces, periods, commas, apostrophes or hyphens'),
  ),
  barangay: z.enum(BARANGAYS, { errorMap: () => ({ message: 'Select a barangay' }) }),
  zone: optText(60),
  street: optText(200),
  contact: phoneField,
  rsbsa: optText(60),
  source: z.preprocess((v) => (v === '' ? null : v), z.enum(RECORD_SOURCES).nullable().optional()),
  remarks: optText(1000),
  /** Set after the user confirms a possible duplicate (same name in the same barangay) is a different person. */
  confirmDuplicate: z.boolean().optional(),
});
export type OwnerCreateInput = z.infer<typeof ownerCreateSchema>;
export const ownerUpdateSchema = ownerCreateSchema.extend({ status: z.enum(OWNER_STATUSES).optional() });

/**
 * Livestock mortality insurance: the office attaches the scanned PCIC application and notes a few
 * details so insured owners and animals can be counted (the policy itself is issued by PCIC).
 */
export const pcicCreateSchema = z
  .object({
    species: z.enum(SPECIES),
    applicationDate: reqPastDate(),
    applicationType: z.enum(PCIC_APPLICATION_TYPES).default('NEW'),
    subsidized: optBool,
    rsbsaRef: optText(60),
    heads: optInt(1, MAX_HEAD),
    fileKeys,
    status: z.enum(PCIC_STATUSES).default('ACTIVE'),
    remarks: optText(500),
    /** The insured tagged animals (ear tags on the application). */
    animalIds: z
      .preprocess(
        (v) => (v == null || v === false ? [] : (Array.isArray(v) ? v : [v]).map(Number)),
        z.array(z.number().int().positive()).max(MAX_HEAD),
      )
      .optional(),
  })
  .refine((v) => !v.animalIds || !v.heads || v.animalIds.length <= v.heads, {
    path: ['animalIds'],
    message: 'More animals are selected than the number of insured heads',
  });

/* ---------- farms ---------- */

export const farmCreateSchema = z.object({
  ownerId: idField('Select an owner'),
  name: reqText(150),
  type: z.enum(FARM_TYPES, { errorMap: () => ({ message: 'Select the farm scale' }) }),
  source: z.preprocess((v) => (v === '' ? null : v), z.enum(RECORD_SOURCES).nullable().optional()),
  barangay: z.enum(BARANGAYS, { errorMap: () => ({ message: 'Select a barangay' }) }),
  zone: optText(60),
  pastureArea: nullableNumber(0),
  /** Pasture / grazing area away from the farm: description and map pin. */
  pastureLocation: optText(250),
  pastureLat: nullableNumber(-90, 90),
  pastureLng: nullableNumber(-180, 180),
  address: optText(250),
  lat: nullableNumber(-90, 90),
  lng: nullableNumber(-180, 180),
  remarks: optText(1000),
  /** Geotag photos of the farm */
  photoKeys,
});
export type FarmCreateInput = z.infer<typeof farmCreateSchema>;
export const farmUpdateSchema = farmCreateSchema.partial();
export const farmLocationSchema = z.object({
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
});
export const farmReassignSchema = z.object({ ownerId: idField('Select an owner') });

/* ---------- population ---------- */

export const groupCreateSchema = z.object({
  farmId: idField('Select a farm'),
  species: z.enum(SPECIES),
  breed: optText(80),
  sex: z.string().default('Mixed'),
  reportingMonth: optMonth,
  count: intField(0, undefined, MAX_HEAD),
  healthStatus: z.string().default('Healthy'),
  purpose: optEnum(ANIMAL_PURPOSES),
  remarks: optText(500),
});
export type GroupCreateInput = z.infer<typeof groupCreateSchema>;
/** Species and counts are not edited here: counts change through monthly updates. */
export const groupUpdateSchema = z.object({
  breed: optText(80),
  sex: z.string().min(1).max(20),
  healthStatus: z.string().min(1).max(40),
  purpose: optEnum(ANIMAL_PURPOSES),
  remarks: optText(500),
});

export const populationUpdateSchema = z.object({
  farmId: idField(),
  month: monthField,
  entries: z
    .array(
      z.object({
        groupId: idField(),
        count: intField(0, undefined, MAX_HEAD),
        reason: optText(200),
      }),
    )
    .min(1, 'No groups to update'),
});
export type PopulationUpdateInput = z.infer<typeof populationUpdateSchema>;

/* ---------- animals & ownership ---------- */

/** An ear tag typed, scanned by a reader or read from a QR link (the code at the end is kept). */
const earTagField = z.preprocess((v) => (typeof v === 'string' ? scanCode(v) : v), optText(40));

export const animalCreateSchema = z.object({
  groupId: idField('Select a population group'),
  earTag: earTagField,
  breed: optText(80),
  sex: z.enum(['Female', 'Male']).default('Female'),
  dob: pastDate(MIN_DOB),
  estimatedAge: optText(40),
  lifeStage: optText(40),
  markings: optText(200),
  cowlick: optText(200),
  purpose: optEnum(ANIMAL_PURPOSES),
  /** Certificate of Ownership of Large Cattle (cattle and carabao) */
  colcNo: optText(60),
  colcDate: pastDate(),
  colcFileKeys: fileKeys,
  health: optText(80),
  photoKeys,
  remarks: optText(500),
  /** RFID chip put on while registering (scanned or typed); 15 digits. */
  chipNumber: optText(30),
  chipKind: optEnum(['EAR_TAG', 'IMPLANT', 'BOLUS'] as const),
  chipDate: pastDate(),
});
export type AnimalCreateInput = z.infer<typeof animalCreateSchema>;
export const animalUpdateSchema = animalCreateSchema
  .omit({ groupId: true, chipNumber: true, chipKind: true, chipDate: true })
  .partial()
  .extend({
    status: z.enum(ANIMAL_STATUSES).optional(),
  });

/** Move a tagged animal to another group on the same farm (e.g. young stock to the adult group). */
export const animalMoveSchema = z.object({
  groupId: idField('Select the new group'),
  reason: optText(200),
});

export const transferCreateSchema = z.object({
  animalId: idField(),
  toFarmId: idField('Select the receiving farm'),
  date: reqPastDate(),
  type: z.enum(TRANSFER_TYPES).default('TRANSFER'),
  remarks: optText(300),
});

/* ---------- stray & violations ---------- */

export const strayCreateSchema = z.object({
  earTag: earTagField,
  ownerId: optId,
  species: z.enum(SPECIES),
  discoveredAt: optDateTime
    .refine((s) => !s || new Date(s).getTime() <= Date.now() + 5 * 60_000, 'Cannot be in the future')
    .refine((s) => !s || s.slice(0, 10) >= MIN_DATE, `Date cannot be before ${MIN_DATE.slice(0, 4)}`),
  barangay: z.enum(BARANGAYS, { errorMap: () => ({ message: 'Select a barangay' }) }),
  location: reqText(200),
  description: optText(1000),
  lat: nullableNumber(-90, 90),
  lng: nullableNumber(-180, 180),
  photoKeys,
});
export const strayUpdateSchema = z.object({
  status: z.enum(STRAY_STATUSES).optional(),
  violations: optInt(0, 1000),
  violationType: optText(80),
  ownerId: optId,
  remarks: optText(1000),
});

/* ---------- disease surveillance ---------- */

export const caseCreateSchema = z
  .object({
    ownerId: idField('Select an owner'),
    farmId: idField('Select a farm'),
    zone: optText(60),
    species: z.enum(SPECIES, { errorMap: () => ({ message: 'Select a species' }) }),
    disease: reqText(150),
    affected: intField(1, undefined, MAX_HEAD),
    deaths: intField(0, undefined, MAX_HEAD),
    symptomsDate: pastDate(),
    reportedAt: pastDate(),
    symptoms: optText(1000),
    clinicalSigns: z.array(z.enum(CLINICAL_SIGNS)).max(CLINICAL_SIGNS.length).optional(),
    reportedBy: optText(120),
    assignedToId: optId,
    sampleInfo: optText(300),
    remarks: optText(1000),
    lat: nullableNumber(-90, 90),
    lng: nullableNumber(-180, 180),
    photoKeys,
    relatedCaseId: optId,
    /** A positive surveillance sample this case is opened from (it is attached to the case). */
    fromSampleId: optId,
  })
  .refine((v) => v.deaths <= v.affected, {
    path: ['deaths'],
    message: 'Deaths cannot exceed animals affected',
  })
  .refine((v) => !v.symptomsDate || v.symptomsDate <= (v.reportedAt ?? isoDate()), {
    path: ['symptomsDate'],
    message: 'Symptoms cannot be observed after the report date',
  });
export type CaseCreateInput = z.infer<typeof caseCreateSchema>;

/** Details that can change while a case is open (species, farm and dates reported stay fixed). */
export const caseUpdateSchema = z
  .object({
    disease: reqText(150),
    zone: optText(60),
    affected: intField(1, undefined, MAX_HEAD),
    deaths: intField(0, undefined, MAX_HEAD),
    symptomsDate: pastDate(),
    symptoms: optText(1000),
    clinicalSigns: z.array(z.enum(CLINICAL_SIGNS)).max(CLINICAL_SIGNS.length).optional(),
    reportedBy: optText(120),
    assignedToId: optId,
    sampleInfo: optText(300),
    remarks: optText(1000),
  })
  .refine((v) => v.deaths <= v.affected, {
    path: ['deaths'],
    message: 'Deaths cannot exceed animals affected',
  });
export const caseCloseSchema = z.object({
  outcome: z.enum(CASE_OUTCOMES, { errorMap: () => ({ message: 'Select the outcome' }) }),
  note: reqText(1000, 'Write the closing remarks / outcome'),
});
export const caseLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const investigationCreateSchema = z
  .object({
    date: pastDate(),
    visitType: z.enum(INVESTIGATION_VISIT_TYPES).default('INITIAL'),
    investigator: optText(120),
    animalsExamined: optInt(0, MAX_HEAD),
    sickCount: optInt(0, MAX_HEAD),
    deadCount: optInt(0, MAX_HEAD),
    clinicalSigns: optText(1000),
    biosecurity: optText(1000),
    actionsTaken: optText(1000),
    samplesCollected: z.preprocess((v) => v === true || v === 'true', z.boolean()).default(false),
    nextVisit: anyDate,
    notes: reqText(2000, 'Write the findings'),
  })
  .refine((v) => v.sickCount == null || v.animalsExamined == null || v.sickCount <= v.animalsExamined, {
    path: ['sickCount'],
    message: 'Sick animals cannot exceed animals examined',
  })
  .refine((v) => !v.nextVisit || v.nextVisit > (v.date ?? isoDate()), {
    path: ['nextVisit'],
    message: 'Next visit must be after the visit date',
  });
/** What is known about the animal a sample came from (as on the Sample Collection Form). */
const sampleAnimal = {
  animalAge: optText(20),
  animalSex: optEnum(['M', 'F'] as const),
  condition: optEnum(ANIMAL_CONDITIONS),
  hoursSinceDeath: optInt(0, 720),
  organs: optText(120),
};
export const labCreateSchema = z
  .object({
    sampleId: reqText(60),
    sampleType: optText(80),
    sampleCount: optInt(1, 10000),
    ...sampleAnimal,
    receivedVia: optEnum(RESULT_RECEIVED_VIA),
    testMethod: optText(80),
    collectedAt: pastDate(),
    laboratory: optText(120),
    labReference: optText(60),
    submittedBy: optText(120),
    sentAt: pastDate(),
    result: z.enum(LAB_RESULTS).default('PENDING'),
    resultDate: pastDate(),
    remarks: optText(500),
  })
  .refine((v) => !v.collectedAt || !v.sentAt || v.sentAt >= v.collectedAt, {
    path: ['sentAt'],
    message: 'Sent date cannot be before the collection date',
  })
  .refine((v) => !v.resultDate || !v.sentAt || v.resultDate >= v.sentAt, {
    path: ['resultDate'],
    message: 'Result date cannot be before the sent date',
  })
  .refine((v) => !v.resultDate || !v.collectedAt || v.resultDate >= v.collectedAt, {
    path: ['resultDate'],
    message: 'Result date cannot be before the collection date',
  })
  .refine((v) => v.result === 'PENDING' || !!v.resultDate, {
    path: ['resultDate'],
    message: 'Enter the date the result was released',
  })
  .refine((v) => v.sampleType !== 'Tissue / Organs' || !!v.organs, {
    path: ['organs'],
    message: 'Enter the organs taken (e.g. spleen, lymph node)',
  });

/* ---------- laboratory submissions (batches) ---------- */

export const labSampleSchema = z.object({
  /** Set when editing a sample already in the batch. */
  id: optId,
  farmId: idField('Select the farm'),
  species: z.enum(SPECIES, { errorMap: () => ({ message: 'Select a species' }) }),
  sampleId: reqText(60),
  sampleType: reqText(80),
  ...sampleAnimal,
  collectedAt: reqPastDate(),
});
export type LabSampleInput = z.infer<typeof labSampleSchema>;
export const labSubmissionSchema = z
  .object({
    purpose: z.enum(LAB_PURPOSES).default('SURVEILLANCE'),
    examination: reqText(120),
    laboratory: reqText(120),
    submittedAt: pastDate(),
    submittedBy: optText(120),
    notedBy: optText(120),
    requestId: optText(60),
    accessionNo: optText(60),
    remarks: optText(2000),
    samples: z.array(labSampleSchema).min(1, 'Add at least one sample').max(200),
  })
  .refine((v) => new Set(v.samples.map((x) => x.sampleId.trim().toLowerCase())).size === v.samples.length, {
    path: ['samples'],
    message: 'Each sample needs its own sample ID',
  })
  .refine(
    (v) => !v.submittedAt || v.samples.every((x) => !x.collectedAt || x.collectedAt <= v.submittedAt!),
    {
      path: ['submittedAt'],
      message: 'Samples cannot be collected after the date submitted',
    },
  );
export type LabSubmissionInput = z.infer<typeof labSubmissionSchema>;
/** Results for a batch as they come back (often by email). */
/** The result of one sample, entered on the Laboratory page (it updates the case, if any). */
export const labResultSchema = z.object({
  result: z.enum(LAB_RESULTS),
  resultDate: optDate,
  receivedVia: optEnum(RESULT_RECEIVED_VIA),
  remarks: optText(500),
});
export type LabResultInput = z.infer<typeof labResultSchema>;

export const labResultsSchema = z.object({
  resultDate: reqPastDate(),
  receivedVia: optEnum(RESULT_RECEIVED_VIA),
  results: z.array(z.object({ id: idField(), result: z.enum(LAB_RESULTS) })).min(1, 'No results to save'),
});

export const responseCreateSchema = z
  .object({
    type: z.enum(RESPONSE_TYPES),
    status: z.enum(RESPONSE_STATUSES).default('COMPLETED'),
    /** Start date; may be in the future only for a planned activity. */
    date: anyDate,
    /** When the measure ends or is lifted (quarantine, movement restriction, checkpoint). */
    endDate: anyDate,
    location: optText(200),
    personnel: optText(200),
    remarks: optText(1000),
    /** Number of animals culled (Culling / depopulation only). */
    heads: optInt(1, MAX_HEAD),
    disposalMethod: optText(80),
  })
  .refine((v) => v.status === 'PLANNED' || !v.date || v.date <= isoDate(), {
    path: ['date'],
    message: 'A future date is only allowed for a planned activity',
  })
  .refine((v) => !v.endDate || !v.date || v.endDate >= v.date, {
    path: ['endDate'],
    message: 'End date cannot be before the start date',
  })
  .refine((v) => v.type !== 'CULLING_DEPOPULATION' || v.status === 'PLANNED' || !!v.heads, {
    path: ['heads'],
    message: 'Enter how many animals were culled',
  })
  // A quarantine, movement restriction or checkpoint is only finished once it is lifted.
  .refine((v) => v.status !== 'COMPLETED' || !RESPONSE_TYPES_WITH_END.includes(v.type) || !!v.endDate, {
    path: ['endDate'],
    message: 'Enter the date it was lifted',
  });

/** Voiding keeps a wrong record (struck through) and excludes it from all figures. */
export const voidSchema = z.object({ reason: reqText(300, 'Write why this record is being voided') });

/* ---------- vaccination ---------- */

export const vaccinationCreateSchema = z
  .object({
    farmId: idField('Select a farm'),
    target: z.enum(VACCINATION_TARGETS).default('GROUP'),
    groupId: optId,
    animalId: optId,
    serviceType: z.enum(SERVICE_TYPES).default('DEWORMING'),
    /** For "Other Field Service": the particular service given */
    serviceOther: optText(120),
    count: intField(1, undefined, MAX_HEAD),
    vaccine: optText(120),
    /** Pregnancy diagnosis result */
    result: optEnum(PD_RESULTS),
    date: pastDate(),
    nextDate: anyDate,
    doseNumber: intField(1, undefined, 20).default(1),
    batch: optText(60),
    administeredBy: optText(120),
    remarks: optText(500),
    /** Geotag photos taken when the service was given */
    photoKeys,
  })
  .refine((v) => v.serviceType !== 'VACCINATION' || !!v.vaccine, {
    path: ['vaccine'],
    message: 'Enter the vaccine used',
  })
  .refine((v) => v.serviceType !== 'PREGNANCY_DIAGNOSIS' || !!v.result, {
    path: ['result'],
    message: 'Select the result',
  })
  .refine((v) => v.serviceType !== 'OTHER' || !!v.serviceOther, {
    path: ['serviceOther'],
    message: 'Specify the service given',
  })
  .refine((v) => (v.target === 'GROUP' ? !!v.groupId : !!v.animalId), {
    path: ['groupId'],
    message: 'Select a target',
  })
  .refine((v) => !v.nextDate || v.nextDate > (v.date ?? isoDate()), {
    path: ['nextDate'],
    message: 'Next schedule must be after the vaccination date',
  })
  .refine(
    (v) => {
      if (!v.nextDate) return true;
      const limit = new Date(`${v.date ?? isoDate()}T00:00:00Z`);
      limit.setUTCFullYear(limit.getUTCFullYear() + 3);
      return v.nextDate <= limit.toISOString().slice(0, 10);
    },
    { path: ['nextDate'], message: 'Next schedule should be within 3 years' },
  );
export type VaccinationCreateInput = z.infer<typeof vaccinationCreateSchema>;

/** Correcting a vaccination's details (who was vaccinated cannot change: void and re-enter for that). */
export const vaccinationUpdateSchema = z
  .object({
    serviceType: z.enum(SERVICE_TYPES).optional(),
    serviceOther: optText(120),
    count: intField(1, undefined, MAX_HEAD),
    vaccine: optText(120),
    result: optEnum(PD_RESULTS),
    date: pastDate(),
    nextDate: anyDate,
    doseNumber: intField(1, undefined, 20).default(1),
    batch: optText(60),
    administeredBy: optText(120),
    remarks: optText(500),
    photoKeys,
  })
  .refine((v) => !v.nextDate || v.nextDate > (v.date ?? isoDate()), {
    path: ['nextDate'],
    message: 'Next schedule must be after the service date',
  });

/* ---------- field visits ---------- */

export const farmVisitCreateSchema = z.object({
  farmId: idField('Select a farm'),
  caseId: optId,
  date: reqPastDate(),
  purpose: z.enum(VISIT_PURPOSES, { errorMap: () => ({ message: 'Select the purpose' }) }),
  findings: z.enum(VISIT_FINDINGS).default('NO_SIGNS'),
  visitedBy: optText(120),
  remarks: optText(2000),
  /** Geotag photos taken at the farm */
  photoKeys,
});
export type FarmVisitCreateInput = z.infer<typeof farmVisitCreateSchema>;
export const farmVisitUpdateSchema = farmVisitCreateSchema.omit({ farmId: true }).partial();

/* ---------- settings ---------- */

export const settingsSchema = z.object({
  officeName: reqText(150),
  cityName: reqText(80),
  defaultRadiusMeters: intField(50, undefined, 50000),
  populationOverdueDays: intField(1, undefined, 365),
  vaccinationUpcomingDays: intField(1, undefined, 365),
  letterheadLine1: optText(150),
  letterheadLine2: optText(150),
  /** "Submitted by" on the laboratory forms */
  officeAddress: optText(200),
  officeContact: optText(60),
  officeEmail: optText(120),
  /** Wrong passwords in a row before an account locks */
  lockoutAttempts: intField(3, 'At least 3', 20),
  /** How long a locked account stays locked */
  lockoutMinutes: intField(1, 'At least 1 minute', 1440),
  /** A signed-in user with no activity for this long is signed out */
  idleTimeoutMinutes: intField(5, 'At least 5 minutes', 720),
  /** An owner's head count change larger than this share of the count is flagged for review… */
  popFlagPercent: intField(1, 'At least 1', 1000),
  /** …but only when it is also at least this many head */
  popFlagMinHeads: intField(1, 'At least 1', 100000),
  /** Registrations and reports waiting longer than this many days are marked overdue */
  reviewDays: intField(1, 'At least 1', 60),
  /** Field visits, services and finished vaccination activities need a geotag photo */
  requireGeoPhoto: z.boolean().default(false),
  /** Accept only Philippine RFID chip numbers (608…). */
  chipPhOnly: z.boolean().default(false),
  /** Farm visits one field staff can do in a day (for suggested service dates). */
  visitsPerStaffPerDay: intField(1, 'At least 1', 30).default(4),
  /** Extra days off for suggested dates (Holy Week, local holidays), one YYYY-MM-DD per line. */
  extraHolidays: z.string().max(2000).default(''),
  /** Heads one staff member can serve at a vaccination or deworming drive (for manpower planning). */
  headsPerStaffPerDrive: intField(10, 'At least 10', 2000).default(100),
  /** A tagged animal not scanned, served or checked for this many days is "unaccounted for". */
  unaccountedDays: intField(30, 'At least 30 days', 1095).default(180),
  /** Warn when a geotag photo is taken farther than this from the farm's pin */
  geoPhotoWarnMeters: intField(50, 'At least 50 m', 20000).default(300),
  /** A new disease report needs its first site visit within this many hours */
  siteVisitHours: intField(1, 'At least 1 hour', 720).default(24),
  /** Every farm inside a new monitoring zone is visited within this many days */
  zoneVisitDays: intField(1, 'At least 1 day', 60).default(7),
  /** Days without new sick farms or cases before a zone is "Ready to lift", per disease */
  liftDays: z.record(z.string(), z.coerce.number().int().min(1).max(365)).default({}),
  /** The same for diseases not listed */
  liftDaysDefault: intField(1, 'At least 1 day', 365).default(28),
  /** A negative case closes by itself after this many days with no new sick animals */
  negativeCloseDays: intField(1, 'At least 1 day', 365).default(14),
});
export type SettingsInput = z.infer<typeof settingsSchema>;

/** Yearly vaccination targets (doses to give per vaccine and species), set by an admin. */
export const vaccinationTargetsSchema = z.object({
  year: intField(2000, undefined, 2100),
  targets: z
    .array(
      z.object({
        vaccine: reqText(120),
        species: z.enum(SPECIES, { errorMap: () => ({ message: 'Select a species' }) }),
        target: intField(1, undefined, 10_000_000),
      }),
    )
    .max(50)
    .refine(
      (ts) => new Set(ts.map((t) => `${t.vaccine.trim().toLowerCase()}|${t.species}`)).size === ts.length,
      { message: 'Each vaccine and species can have only one target' },
    ),
});
export type VaccinationTargetsInput = z.infer<typeof vaccinationTargetsSchema>;

/* ---------- reports ---------- */

export const reportQuerySchema = z
  .object({
    barangay: optText(80),
    species: optText(40),
    from: anyDate,
    to: anyDate,
  })
  .refine((v) => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: '"To" is before "From"' });
