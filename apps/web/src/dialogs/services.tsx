import { Camera, ClipboardCheck, Copy, Home, Package, Stethoscope, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  MAX_HEAD,
  MIN_DATE,
  SERVICE_SPECIES_ORDER,
  VACCINE_PRODUCTS,
  SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
  LARGE_RUMINANT_SERVICES,
  PD_RESULTS,
  PD_RESULT_LABELS,
  isLargeRuminant,
  VISIT_FINDINGS,
  VISIT_FINDING_LABELS,
  VISIT_PURPOSES,
  VISIT_PURPOSE_LABELS,
  farmVisitCreateSchema,
  farmVisitUpdateSchema,
  isoDate,
  vaccinationCreateSchema,
  vaccinationUpdateSchema,
  type ServiceType,
  type VisitPurpose,
  OTHER_SERVICES,
  SERVICE_PRODUCTS,
  FINDING_PRESETS,
  NEXT_DATE_PRESETS,
  daysBetween,
  plusDays,
} from '@livestock/shared';
import { ApiError, isQueued, mutate } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useLookups, useResetOnOpen, useSave } from '@/lib/hooks';
import { err, useZodForm } from '@/components/forms';
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { ChoiceInput, FormChoice, useStaffNames } from '@/components/ChoiceInput';
import { GeoBadge, GeoPhotoField, checkGeoPhoto, useGeoRule } from '@/components/GeoPhotoPicker';
import { FormSection } from '@/components/FormLayout';

interface DialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

/* ---------------- deworming & veterinary services ---------------- */

/** The usual products of a service (vaccines for vaccination), for its drop-down. */
export const productsFor = (t: ServiceType): readonly string[] =>
  t === 'VACCINATION' ? VACCINE_PRODUCTS : (SERVICE_PRODUCTS[t] ?? []);

export const PRODUCT_LABEL: Record<ServiceType, string> = {
  DEWORMING: 'Dewormer used',
  VACCINATION: 'Vaccine used *',
  CHECKUP: 'Medicine / vitamins given',
  PREGNANCY_DIAGNOSIS: 'Method (e.g. rectal palpation)',
  INSEMINATION: 'Semen / bull used',
  TREATMENT: 'Medicine given',
  OTHER: 'Product / material used',
};
const COUNT_LABEL: Record<ServiceType, string> = {
  DEWORMING: 'No. of heads dewormed *',
  VACCINATION: 'No. of heads vaccinated *',
  CHECKUP: 'No. of heads checked *',
  PREGNANCY_DIAGNOSIS: 'No. of heads examined *',
  INSEMINATION: 'No. of heads inseminated *',
  TREATMENT: 'No. of heads treated *',
  OTHER: 'No. of heads served *',
};
const speciesRank = (s: string) => {
  const i = (SERVICE_SPECIES_ORDER as readonly string[]).indexOf(s);
  return i < 0 ? 99 : i;
};

/** The service given, as a drop-down. */
export function ServiceTypePicker({
  value,
  onChange,
  allowed = SERVICE_TYPES,
  id,
}: {
  value: ServiceType;
  onChange: (t: ServiceType) => void;
  allowed?: readonly ServiceType[];
  id?: string;
}) {
  return (
    <Select
      id={id}
      aria-label="Service"
      value={value}
      onChange={(e) => onChange(e.target.value as ServiceType)}
    >
      {allowed.map((t) => (
        <option key={t} value={t}>
          {SERVICE_TYPE_LABELS[t]}
        </option>
      ))}
    </Select>
  );
}

/* "Same as Last Record": the last service saved on this device, to fill the next one quickly. */
interface LastService {
  serviceType: string;
  vaccine?: string | null;
  serviceOther?: string | null;
  batch?: string | null;
  administeredBy?: string | null;
  remarks?: string | null;
  nextDays?: number | null;
}
const LAST_KEY = 'livestock:last-service';
function rememberLast(v: Record<string, unknown>) {
  try {
    const date = String(v.date ?? '');
    const next = String(v.nextDate ?? '');
    const last: LastService = {
      serviceType: String(v.serviceType ?? 'DEWORMING'),
      vaccine: (v.vaccine as string) || null,
      serviceOther: (v.serviceOther as string) || null,
      batch: (v.batch as string) || null,
      administeredBy: (v.administeredBy as string) || null,
      remarks: (v.remarks as string) || null,
      nextDays: date && next ? daysBetween(date, next) : null,
    };
    localStorage.setItem(LAST_KEY, JSON.stringify(last));
  } catch {
    // Private mode or storage full: the shortcut is simply not offered.
  }
}
function readLast(): LastService | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    const v = raw ? (JSON.parse(raw) as LastService) : null;
    return v && (SERVICE_TYPES as readonly string[]).includes(v.serviceType) ? v : null;
  } catch {
    return null;
  }
}

/** Tappable quick picks under a field (findings, "next in 3 months"…). */
function PresetChips({
  options,
  onPick,
  label,
}: {
  options: readonly string[];
  onPick: (x: string) => void;
  label?: string;
}) {
  if (!options.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {label && <span className="text-[12.5px] text-slate-500">{label}:</span>}
      {options.map((x) => (
        <button
          key={x}
          type="button"
          onClick={() => onPick(x)}
          className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[12.5px] text-slate-700 hover:border-brand hover:bg-brand-light"
        >
          {x}
        </button>
      ))}
    </div>
  );
}

/** Record a deworming, check-up, vaccination, treatment or other field service. */
export function ServiceDialog({
  open,
  onOpenChange,
  farmId,
  defaultType = 'DEWORMING',
}: DialogProps & { farmId?: number; defaultType?: ServiceType }) {
  const { data: lookups } = useLookups();
  const { user } = useAuth();
  const form = useZodForm(vaccinationCreateSchema, {});
  useResetOnOpen(open, form, {
    serviceType: defaultType,
    farmId: farmId ? String(farmId) : '',
    target: 'GROUP',
    groupId: '',
    animalId: '',
    count: '1',
    vaccine: '',
    result: '',
    date: isoDate(),
    nextDate: '',
    doseNumber: '1',
    batch: '',
    administeredBy: user?.name ?? '',
    remarks: '',
  } as any);
  const type = (form.watch('serviceType') ?? 'DEWORMING') as ServiceType;
  const geo = useGeoRule();
  const [photos, setPhotos] = useState<File[]>([]);
  useEffect(() => {
    if (open) setPhotos([]);
  }, [open]);
  const save = useSave<any>('POST', '/api/vaccinations', {
    success: `${SERVICE_TYPE_LABELS[type]} recorded.`,
    files: () => photos,
    photoField: 'photoKeys',
    label: (b) =>
      `${SERVICE_TYPE_LABELS[b.serviceType as ServiceType] ?? 'Service'}${b.vaccine ? `: ${b.vaccine}` : ''}`,
    form,
    onDone: (res) => {
      // The Inventory ran short: tell staff so the stock can be counted.
      const w = (res as { supplyWarning?: string | null }).supplyWarning;
      if (w) toast.warning(w, { duration: 10000 });
      const closed = (res as { closedRequest?: string | null }).closedRequest;
      if (closed) toast.info(`Owner request ${closed} marked completed. The owner was told.`, { duration: 8000 });
      rememberLast(form.getValues() as Record<string, unknown>);
      onOpenChange(false);
    },
  });
  const e = form.formState.errors;
  const staff = useStaffNames();
  const last = open ? readLast() : null;
  const fId = Number(form.watch('farmId'));
  const target = form.watch('target');
  // Pregnancy diagnosis and insemination are given to cattle and carabao only.
  const ruminantOnly = LARGE_RUMINANT_SERVICES.includes(type);
  const groups = (lookups?.groups ?? [])
    .filter((g) => g.farmId === fId && (!ruminantOnly || isLargeRuminant(g.species)))
    .sort((a, b) => speciesRank(a.species) - speciesRank(b.species));
  const animals = (lookups?.animals ?? []).filter(
    (a) => a.farmId === fId && (!ruminantOnly || isLargeRuminant(a.species)),
  );
  const group = groups.find((g) => String(g.id) === String(form.watch('groupId')));
  const date = form.watch('date');
  const farms = lookups?.farms ?? [];
  const isVax = type === 'VACCINATION';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record Deworming / Veterinary Service"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="service-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="service-form"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          if (!checkGeoPhoto(form, geo.required, photos.length, 'this service')) return;
          save.mutate({
            ...v,
            photoKeys: [],
            // Dose number and batch apply to vaccinations only.
            ...(isVax ? {} : { doseNumber: 1, batch: null }),
          });
        })}
        className="space-y-4"
      >
        {last && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-[14px] text-sky-900">
            <span>
              Last record: <b>{SERVICE_TYPE_LABELS[last.serviceType as ServiceType] ?? 'Service'}</b>
              {last.vaccine ? ` · ${last.vaccine}` : ''}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const d = (form.getValues('date') as string) || isoDate();
                const set = (k: string, v: unknown) =>
                  form.setValue(k as any, v as any, { shouldDirty: true });
                set('serviceType', last.serviceType);
                set('vaccine', last.vaccine ?? '');
                set('serviceOther', last.serviceOther ?? '');
                set('batch', last.batch ?? '');
                set('administeredBy', last.administeredBy ?? '');
                set('remarks', last.remarks ?? '');
                set('nextDate', last.nextDays ? plusDays(d, last.nextDays) : '');
                toast.success('Filled in from the last record. Check the farm and animals.');
              }}
            >
              <Copy /> Same as Last Record
            </Button>
          </div>
        )}
        <FormSection icon={Stethoscope} title="Service" description="What was given and when.">
          <Field label="Service *">
            <ServiceTypePicker
              value={type}
              onChange={(t) => {
                form.setValue('serviceType', t as any, { shouldDirty: true });
                // A group of another species cannot get pregnancy diagnosis or insemination.
                if (LARGE_RUMINANT_SERVICES.includes(t)) {
                  const g = (lookups?.groups ?? []).find(
                    (x) => String(x.id) === String(form.getValues('groupId')),
                  );
                  if (g && !isLargeRuminant(g.species)) form.setValue('groupId', '' as any);
                }
              }}
            />
          </Field>
          <Field label="Date *" error={err(e, 'date')}>
            <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
          </Field>
          {type === 'OTHER' && (
            <Field label="Service Given *" error={err(e, 'serviceOther')} className="sm:col-span-2">
              <ChoiceInput
                value={(form.watch('serviceOther') as string) ?? ''}
                onChange={(x) => form.setValue('serviceOther', x as any, { shouldDirty: true })}
                options={OTHER_SERVICES}
                placeholder="Select the service…"
                invalid={!!e.serviceOther}
              />
            </Field>
          )}
          {ruminantOnly && (
            <p className="-mt-2 text-[13px] text-slate-500 sm:col-span-2">For cattle and carabao only.</p>
          )}
        </FormSection>

        <FormSection icon={Home} title="Farm and Animals" description="Who received the service.">
          <Field label="Farm *" error={err(e, 'farmId')} className="sm:col-span-2">
            <Select
              {...form.register('farmId', {
                onChange: () => {
                  form.setValue('groupId', '' as any);
                  form.setValue('animalId', '' as any);
                },
              })}
              aria-invalid={!!e.farmId}
              aria-label="Farm"
            >
              <option value="">Select farm...</option>
              {farms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.code} · {f.name} ({f.barangay})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Animals Served" error={err(e, 'target')}>
            <Select {...form.register('target')}>
              <option value="GROUP">Livestock on the farm (by species)</option>
              <option value="ANIMAL">One tagged animal</option>
            </Select>
          </Field>
          {target === 'ANIMAL' ? (
            <Field label="Tagged Animal *" error={err(e, 'groupId') ?? err(e, 'animalId')}>
              <Select {...form.register('animalId')} disabled={!fId}>
                <option value="">{fId ? 'Select...' : 'Select farm first'}</option>
                {animals.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.earTag ?? 'No tag'} · {a.species} · {a.code}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Species / Group *" error={err(e, 'groupId')}>
              <Select
                {...form.register('groupId', {
                  onChange: (ev) => {
                    // The number served starts at the group's head count.
                    const g = groups.find((x) => String(x.id) === ev.target.value);
                    if (g) form.setValue('count', String(g.count) as any, { shouldValidate: true });
                  },
                })}
                disabled={!fId}
              >
                <option value="">
                  {!fId
                    ? 'Select farm first'
                    : groups.length
                      ? 'Select...'
                      : 'No cattle or carabao on this farm'}
                </option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.species}
                    {g.breed ? ` (${g.breed})` : ''} · {g.count} head · {g.code}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label={COUNT_LABEL[type]}
            error={err(e, 'count')}
            hint={
              target === 'GROUP' && group ? `${group.species} on this farm: ${group.count} head` : undefined
            }
          >
            <Input
              type="number"
              min={1}
              max={target === 'GROUP' ? group?.count : 1}
              {...form.register('count')}
              disabled={target === 'ANIMAL'}
            />
          </Field>
          {type === 'PREGNANCY_DIAGNOSIS' && (
            <Field label="Result *" error={err(e, 'result')}>
              <Select {...form.register('result')} aria-invalid={!!e.result}>
                <option value="">Select...</option>
                {PD_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {PD_RESULT_LABELS[r]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FormSection>

        <FormSection icon={Package} title="Product and Next Schedule">
          <Field label={PRODUCT_LABEL[type]} error={err(e, 'vaccine')}>
            <FormChoice form={form} name="vaccine" options={productsFor(type)} invalid={!!e.vaccine} />
          </Field>
          <div>
            <Field
              label={isVax ? 'Next dose' : `Next ${SERVICE_TYPE_LABELS[type].toLowerCase()}`}
              error={err(e, 'nextDate')}
              hint="Optional — adds a reminder"
            >
              <Input type="date" min={date || isoDate()} {...form.register('nextDate')} />
            </Field>
            <PresetChips
              label="Next in"
              options={NEXT_DATE_PRESETS.map((p) => p.label)}
              onPick={(l) => {
                const p = NEXT_DATE_PRESETS.find((x) => x.label === l)!;
                form.setValue('nextDate', plusDays(date || isoDate(), p.days) as any, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
              }}
            />
          </div>
          {isVax && (
            <>
              <Field label="Dose Number" error={err(e, 'doseNumber')}>
                <Input type="number" min={1} {...form.register('doseNumber')} />
              </Field>
              <Field label="Batch / lot no." error={err(e, 'batch')}>
                <Input {...form.register('batch')} />
              </Field>
            </>
          )}
        </FormSection>

        <FormSection icon={UserRound} title="Done By and Findings">
          <Field label="Done By" error={err(e, 'administeredBy')}>
            <FormChoice form={form} name="administeredBy" options={staff} placeholder="Select staff…" />
          </Field>
          <div>
            <Field label="Remarks / Findings" error={err(e, 'remarks')}>
              <Input {...form.register('remarks')} placeholder="Optional" />
            </Field>
            <PresetChips
              options={FINDING_PRESETS[type] ?? []}
              onPick={(x) => {
                const cur = ((form.getValues('remarks') as string) ?? '').trim();
                if (cur.split('; ').includes(x)) return;
                form.setValue('remarks', (cur ? `${cur}; ${x}` : x).slice(0, 500) as any, {
                  shouldDirty: true,
                });
              }}
            />
          </div>
        </FormSection>

        <FormSection
          icon={Camera}
          title="Geotag Photos"
          description="Taken at the farm. The place, date and time are printed on each photo."
          cols={1}
          aside={<GeoBadge required={geo.required} />}
        >
          <GeoPhotoField
            hideLabel
            files={photos}
            onFilesChange={(f) => {
              setPhotos(f);
              form.clearErrors('photoKeys');
            }}
            required={geo.required}
            warnMeters={geo.warnMeters}
            error={err(e, 'photoKeys')}
            title={`${type === 'OTHER' ? 'Veterinary Service' : SERVICE_TYPE_LABELS[type]} · ${
              farms.find((f) => f.id === fId)?.name ?? 'Naga City'
            }`}
            farm={farms.find((f) => f.id === fId) ?? null}
          />
        </FormSection>
      </form>
    </Dialog>
  );
}

export interface ServiceEditRecord {
  id: number;
  code: string;
  species: string;
  result?: string | null;
  serviceType: string;
  serviceOther?: string | null;
  target: string;
  targetLabel: string;
  vaccine: string | null;
  date: string;
  nextDate: string | null;
  count: number;
  doseNumber: number;
  batch: string | null;
  administeredBy: string | null;
  remarks: string | null;
  photoKeys?: string[];
  farmId?: number;
  farmName?: string | null;
}

/** Fix the details of a service record. The farm and animals served stay the same. */
export function ServiceEditDialog({
  open,
  onOpenChange,
  record: v,
}: DialogProps & { record: ServiceEditRecord | null }) {
  const form = useZodForm(vaccinationUpdateSchema, {});
  useResetOnOpen(open, form, {
    serviceType: v?.serviceType ?? 'DEWORMING',
    serviceOther: v?.serviceOther ?? '',
    vaccine: v?.vaccine ?? '',
    result: v?.result ?? '',
    date: v?.date ?? isoDate(),
    nextDate: v?.nextDate ?? '',
    count: String(v?.count ?? 1),
    doseNumber: String(v?.doseNumber ?? 1),
    batch: v?.batch ?? '',
    administeredBy: v?.administeredBy ?? '',
    remarks: v?.remarks ?? '',
  } as any);
  const geo = useGeoRule();
  const { data: lookups } = useLookups();
  const [photos, setPhotos] = useState<File[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  useEffect(() => {
    if (open) {
      setPhotos([]);
      setKept(v?.photoKeys ?? []);
    }
  }, [open, v]);
  const save = useSave<any>('PATCH', `/api/vaccinations/${v?.id}`, {
    success: 'Record updated.',
    label: () => `Edit ${v?.code}`,
    files: () => photos,
    photoField: 'photoKeys',
    form,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const staff = useStaffNames();
  const type = (form.watch('serviceType') ?? 'DEWORMING') as ServiceType;
  if (!v) return null;
  const isVax = type === 'VACCINATION';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${v.code}`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="service-edit" type="submit" loading={save.isPending}>
            Save Changes
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[14px] text-slate-600">
        Animals served: <b className="font-medium text-slate-800">{v.targetLabel}</b>. The farm and animals
        cannot be changed here; a veterinarian or the administrator can void a record entered by mistake.
      </p>
      <form
        id="service-edit"
        noValidate
        onSubmit={form.handleSubmit((x) => {
          if (x.serviceType === 'VACCINATION' && !x.vaccine) {
            form.setError('vaccine', { type: 'manual', message: 'Enter the vaccine used' });
            return;
          }
          if (x.serviceType === 'PREGNANCY_DIAGNOSIS' && !x.result) {
            form.setError('result', { type: 'manual', message: 'Select the result' });
            return;
          }
          if (x.serviceType === 'OTHER' && !x.serviceOther) {
            form.setError('serviceOther', { type: 'manual', message: 'Specify the service given' });
            return;
          }
          save.mutate({ ...x, photoKeys: kept });
        })}
        className="space-y-4"
      >
        <FormSection icon={Stethoscope} title="Service">
          <Field label="Service *">
            <ServiceTypePicker
              value={type}
              allowed={SERVICE_TYPES.filter(
                (t) => isLargeRuminant(v.species) || !LARGE_RUMINANT_SERVICES.includes(t),
              )}
              onChange={(t) => form.setValue('serviceType', t as any, { shouldDirty: true })}
            />
          </Field>
          <Field label="Date *" error={err(e, 'date')}>
            <Input type="date" max={isoDate()} {...form.register('date')} />
          </Field>
          {type === 'OTHER' && (
            <Field label="Service Given *" error={err(e, 'serviceOther')} className="sm:col-span-2">
              <ChoiceInput
                value={(form.watch('serviceOther') as string) ?? ''}
                onChange={(x) => form.setValue('serviceOther', x as any, { shouldDirty: true })}
                options={OTHER_SERVICES}
                placeholder="Select the service…"
                invalid={!!e.serviceOther}
              />
            </Field>
          )}
          <Field label={COUNT_LABEL[type]} error={err(e, 'count')}>
            <Input
              type="number"
              min={1}
              max={MAX_HEAD}
              readOnly={v.target === 'ANIMAL'}
              {...form.register('count')}
            />
          </Field>
          {type === 'PREGNANCY_DIAGNOSIS' && (
            <Field label="Result *" error={err(e, 'result')}>
              <Select {...form.register('result')} aria-invalid={!!e.result}>
                <option value="">Select...</option>
                {PD_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {PD_RESULT_LABELS[r]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FormSection>

        <FormSection icon={Package} title="Product and Next Schedule">
          <Field label={PRODUCT_LABEL[type]} error={err(e, 'vaccine')}>
            <FormChoice form={form} name="vaccine" options={productsFor(type)} invalid={!!e.vaccine} />
          </Field>
          <Field label="Next Schedule" error={err(e, 'nextDate')}>
            <Input type="date" {...form.register('nextDate')} />
          </Field>
          {isVax && (
            <>
              <Field label="Dose Number *" error={err(e, 'doseNumber')}>
                <Input type="number" min={1} max={20} {...form.register('doseNumber')} />
              </Field>
              <Field label="Batch / lot no." error={err(e, 'batch')}>
                <Input {...form.register('batch')} />
              </Field>
            </>
          )}
        </FormSection>

        <FormSection icon={UserRound} title="Done By and Remarks">
          <Field label="Done By" error={err(e, 'administeredBy')}>
            <FormChoice form={form} name="administeredBy" options={staff} placeholder="Select staff…" />
          </Field>
          <Field label="Remarks" error={err(e, 'remarks')}>
            <Input {...form.register('remarks')} placeholder="Optional" />
          </Field>
        </FormSection>

        <FormSection icon={Camera} title="Geotag Photos" cols={1} aside={<GeoBadge />}>
          <GeoPhotoField
            hideLabel
            files={photos}
            onFilesChange={setPhotos}
            existing={kept}
            onExistingChange={setKept}
            warnMeters={geo.warnMeters}
            title={`${SERVICE_TYPE_LABELS[type]} · ${v.farmName ?? 'Naga City'}`}
            farm={(lookups?.farms ?? []).find((f) => f.id === v.farmId) ?? null}
            error={err(e, 'photoKeys')}
          />
        </FormSection>
      </form>
    </Dialog>
  );
}

/* ---------------- field visits ---------------- */

export interface VisitRecord {
  id: number;
  code: string;
  date: string;
  farmId: number;
  farmName: string | null;
  barangay: string | null;
  caseId: number | null;
  caseCode: string | null;
  caseDisease: string | null;
  purpose: string;
  purposeLabel: string;
  findings: string;
  findingsLabel: string;
  visitedBy: string | null;
  remarks: string | null;
  photoKeys?: string[];
}

/** A population group as the visit form needs it. */
export interface VisitGroup {
  id: number;
  code: string;
  species: string;
  breed: string | null;
  count: number;
  tagged: number;
}

interface CountRow {
  count: string;
}
interface ServiceRow {
  type: '' | ServiceType;
  count: string;
  product: string;
}

/**
 * Record a field visit: the office's main field activity. In one form the staff note the purpose and
 * findings, update the head count and record deworming or other
 * services given during the visit. Editing a visit changes the visit details only.
 */
export function FarmVisitDialog({
  open,
  onOpenChange,
  farm,
  groups = [],
  cases = [],
  visit,
  defaultPurpose = 'ROUTINE',
  defaultCaseId,
}: DialogProps & {
  farm: { id: number; name: string };
  groups?: VisitGroup[];
  /** Open disease cases the visit can be linked to (e.g. monitoring around an outbreak). */
  cases?: { id: number; code: string; disease: string }[];
  visit?: VisitRecord | null;
  defaultPurpose?: VisitPurpose;
  defaultCaseId?: number;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const editing = !!visit;
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const staff = useStaffNames();
  const [v, setV] = useState({
    date: isoDate(),
    purpose: defaultPurpose as string,
    findings: 'NO_SIGNS',
    visitedBy: '',
    remarks: '',
    caseId: '',
  });
  const [updateCounts, setUpdateCounts] = useState(false);
  const [counts, setCounts] = useState<Record<number, CountRow>>({});
  const [giveServices, setGiveServices] = useState(false);
  const [services, setServices] = useState<Record<number, ServiceRow>>({});
  const geo = useGeoRule();
  const { data: lookups } = useLookups();
  const farmPin = (lookups?.farms ?? []).find((f) => f.id === farm.id) ?? { id: farm.id, name: farm.name };
  const [photos, setPhotos] = useState<File[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  const sorted = [...groups].sort((a, b) => speciesRank(a.species) - speciesRank(b.species));

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setBusy(false);
    setPhotos([]);
    setKept(visit?.photoKeys ?? []);
    setV({
      date: visit?.date ?? isoDate(),
      purpose: visit?.purpose ?? defaultPurpose,
      findings: visit?.findings ?? 'NO_SIGNS',
      visitedBy: visit?.visitedBy ?? user?.name ?? '',
      remarks: visit?.remarks ?? '',
      caseId: visit?.caseId ? String(visit.caseId) : defaultCaseId ? String(defaultCaseId) : '',
    });
    setUpdateCounts(!editing && defaultPurpose === 'ROUTINE' && groups.length > 0);
    setGiveServices(!editing && (defaultPurpose === 'DEWORMING' || defaultPurpose === 'CHECKUP'));
    setCounts(Object.fromEntries(groups.map((g) => [g.id, { count: String(g.count) }])));
    const svc: ServiceType | '' =
      defaultPurpose === 'DEWORMING' ? 'DEWORMING' : defaultPurpose === 'CHECKUP' ? 'CHECKUP' : '';
    setServices(
      Object.fromEntries(
        groups.map((g) => [
          g.id,
          {
            // Deworming is mainly for goats and cattle (and carabao); other species start unticked.
            type:
              svc === 'DEWORMING' && !['Goat', 'Cattle', 'Carabao', 'Sheep'].includes(g.species) ? '' : svc,
            count: String(g.count),
            product: '',
          },
        ]),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // When the purpose changes on a new visit, suggest the matching service for the farm's animals.
  const onPurpose = (p: string) => {
    setV((x) => ({ ...x, purpose: p }));
    if (editing) return;
    if (p === 'DEWORMING' || p === 'CHECKUP') {
      setGiveServices(true);
      setServices((s) =>
        Object.fromEntries(
          groups.map((g) => [
            g.id,
            {
              ...(s[g.id] ?? { count: String(g.count), product: '' }),
              type:
                p === 'DEWORMING' && !['Goat', 'Cattle', 'Carabao', 'Sheep'].includes(g.species)
                  ? ''
                  : (p as ServiceType),
            },
          ]),
        ),
      );
    }
    if (p === 'ROUTINE' && groups.length) setUpdateCounts(true);
  };

  const close = () => onOpenChange(false);

  const submit = async () => {
    const errs: Record<string, string> = {};
    const base = {
      date: v.date,
      purpose: v.purpose,
      findings: v.findings,
      visitedBy: v.visitedBy || null,
      remarks: v.remarks || null,
      caseId: v.caseId ? Number(v.caseId) : null,
    };
    const parsed = (editing ? farmVisitUpdateSchema : farmVisitCreateSchema).safeParse(
      editing ? base : { ...base, farmId: farm.id },
    );
    if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;

    const countEntries = updateCounts
      ? sorted.map((g) => {
          const r = counts[g.id];
          const n = Number(r?.count);
          if (r?.count === '' || isNaN(n) || n < 0) errs[`count-${g.id}`] = 'Enter the head count';
          else if (n < g.tagged) errs[`count-${g.id}`] = `At least ${g.tagged} (tagged animals)`;
          return { groupId: g.id, count: n, reason: `Field visit ${v.date}` };
        })
      : [];
    const serviceEntries = giveServices
      ? sorted
          .filter((g) => services[g.id]?.type)
          .map((g) => {
            const r = services[g.id]!;
            const n = Number(r.count);
            if (!n || n < 1) errs[`svc-${g.id}`] = 'Enter how many heads';
            else if (n > Number(updateCounts ? counts[g.id]?.count : g.count))
              errs[`svc-${g.id}`] = 'More than the head count';
            if (r.type === 'VACCINATION' && !r.product.trim()) errs[`svc-${g.id}`] = 'Enter the vaccine used';
            if (r.type === 'OTHER' && !r.product.trim()) errs[`svc-${g.id}`] = 'Specify the service given';
            return {
              serviceType: r.type,
              farmId: farm.id,
              target: 'GROUP',
              groupId: g.id,
              count: n,
              // For "Other", the box holds the particular service given.
              ...(r.type === 'OTHER'
                ? { serviceOther: r.product.trim() || null, vaccine: null }
                : { vaccine: r.product.trim() || null }),
              date: v.date,
              administeredBy: v.visitedBy || null,
              remarks: 'Given during field visit',
            };
          })
      : [];
    if (giveServices && !serviceEntries.length && !Object.keys(errs).length)
      errs.services = 'Choose a service for at least one species, or untick “Services given”.';
    if (!editing && geo.required && !photos.length)
      errs.photoKeys = 'Take a geotag photo at the farm to record the visit.';
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Please correct the highlighted fields.');
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        const r = await mutate(
          'PATCH',
          `/api/farm-visits/${visit!.id}`,
          { ...base, photoKeys: kept },
          { label: `Edit field visit ${visit!.code}`, files: photos, photoField: 'photoKeys' },
        );
        if (isQueued(r)) toast.info('Saved offline — it will sync automatically when you are back online.');
        else toast.success('Field visit updated.');
      } else {
        const res = await mutate<{ code: string; photoKeys?: string[] }>(
          'POST',
          '/api/farm-visits',
          { ...base, farmId: farm.id, photoKeys: [] },
          { label: `Field visit — ${farm.name}`, files: photos, photoField: 'photoKeys' },
        );
        const queued = isQueued(res);
        // Services given during the visit carry the visit's geotag photos.
        const visitPhotos = queued ? null : ((res as { photoKeys?: string[] }).photoKeys ?? []);
        if (countEntries.length)
          await mutate(
            'POST',
            '/api/population/updates',
            { farmId: farm.id, month: v.date.slice(0, 7), entries: countEntries },
            { label: `Head count from field visit — ${farm.name}` },
          );
        for (const s of serviceEntries)
          await mutate(
            'POST',
            '/api/vaccinations',
            { ...s, photoKeys: visitPhotos ?? [] },
            {
              label: `${SERVICE_TYPE_LABELS[s.serviceType as ServiceType]} — ${farm.name}`,
              // Saved offline: the photos go with each service so they sync on their own.
              ...(visitPhotos ? {} : { files: photos, photoField: 'photoKeys' }),
            },
          );
        const extra = [
          countEntries.length && 'head count updated',
          serviceEntries.length &&
            `${serviceEntries.length} service record${serviceEntries.length > 1 ? 's' : ''} added`,
        ].filter(Boolean);
        if (queued) toast.info('Saved offline — it will sync automatically when you are back online.');
        else {
          toast.success(
            `Field visit ${(res as { code: string }).code} recorded${extra.length ? ` (${extra.join(', ')})` : ''}.`,
          );
          // Sick animals at a farm being monitored: the system opened a suspected case.
          const opened = (res as { openedCase?: { id: number; code: string } | null }).openedCase;
          if (opened)
            toast.warning(`Sick animals found: ${opened.code} was opened as a suspected case.`, {
              description: 'It is linked to the first case. Add the details on its Steps tab.',
              action: { label: 'Open', onClick: () => window.location.assign(`/cases/${opened.id}`) },
              duration: 12000,
            });
        }
      }
      qc.invalidateQueries();
      close();
    } catch (e) {
      // The visit may already be saved; refresh so the farm page shows what was kept.
      qc.invalidateQueries();
      if (e instanceof ApiError && e.fieldErrors) {
        const fe: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(e.fieldErrors)) fe[k] = msgs[0];
        setErrors(fe);
      }
      toast.error(e instanceof ApiError ? e.message : 'Could not save the field visit.');
    } finally {
      setBusy(false);
    }
  };

  const setCount = (id: number, patch: Partial<CountRow>) =>
    setCounts((c) => ({
      ...c,
      [id]: { ...(c[id] ?? { count: '0' }), ...patch },
    }));
  const setService = (id: number, patch: Partial<ServiceRow>) =>
    setServices((s) => ({ ...s, [id]: { ...(s[id] ?? { type: '', count: '0', product: '' }), ...patch } }));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${visit!.code}` : `Record Field Visit — ${farm.name}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {editing ? 'Save Changes' : 'Save Visit'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormSection
          icon={ClipboardCheck}
          title="Visit Details"
          description={`${farm.name}: what the visit was for and what was found.`}
          cols={4}
        >
          <Field label="Date of Visit *" error={errors.date}>
            <Input
              type="date"
              min={MIN_DATE}
              max={isoDate()}
              value={v.date}
              onChange={(e) => setV((x) => ({ ...x, date: e.target.value }))}
            />
          </Field>
          <Field label="Purpose *" error={errors.purpose}>
            <Select value={v.purpose} onChange={(e) => onPurpose(e.target.value)}>
              {VISIT_PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {VISIT_PURPOSE_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Findings *" error={errors.findings}>
            <Select value={v.findings} onChange={(e) => setV((x) => ({ ...x, findings: e.target.value }))}>
              {VISIT_FINDINGS.map((f) => (
                <option key={f} value={f}>
                  {VISIT_FINDING_LABELS[f]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Visited By" error={errors.visitedBy}>
            <ChoiceInput
              value={v.visitedBy}
              options={staff}
              placeholder="Select staff…"
              onChange={(x) => setV((y) => ({ ...y, visitedBy: x }))}
            />
          </Field>
          {(cases.length > 0 || v.caseId) && (
            <Field
              label="Related Disease Case"
              error={errors.caseId}
              hint="Link the visit when it checks a farm near a reported case."
              className="sm:col-span-2"
            >
              <Select value={v.caseId} onChange={(e) => setV((x) => ({ ...x, caseId: e.target.value }))}>
                <option value="">None</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.disease}
                  </option>
                ))}
                {v.caseId && !cases.some((c) => String(c.id) === v.caseId) && (
                  <option value={v.caseId}>{visit?.caseCode ?? `Case ${v.caseId}`}</option>
                )}
              </Select>
            </Field>
          )}
          <Field
            label="Remarks"
            error={errors.remarks}
            className={cases.length || v.caseId ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-4'}
          >
            <Textarea
              rows={2}
              value={v.remarks}
              placeholder="What was seen or done during the visit"
              onChange={(e) => setV((x) => ({ ...x, remarks: e.target.value }))}
            />
          </Field>
          {v.findings === 'SICK_ANIMALS' && !editing && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[14px] text-amber-800 sm:col-span-2 lg:col-span-4">
              Sick animals found: if this farm is inside a monitoring zone (or the visit is for a case), a
              suspected case opens by itself when you save. Otherwise, file a disease report afterwards.
            </p>
          )}
        </FormSection>

        <FormSection
          icon={Camera}
          title="Geotag Photos at the Farm"
          description="Proof of the visit. The place, date and time are printed on each photo."
          cols={1}
          aside={<GeoBadge required={geo.required && !editing} />}
        >
          <GeoPhotoField
            hideLabel
            label="Geotag Photos at the Farm"
            files={photos}
            onFilesChange={(f) => {
              setPhotos(f);
              setErrors(({ photoKeys: _drop, ...rest }) => rest);
            }}
            existing={kept}
            onExistingChange={setKept}
            required={geo.required && !editing}
            warnMeters={geo.warnMeters}
            title={`Field Visit · ${farm.name}`}
            farm={farmPin}
            error={errors.photoKeys}
          />
        </FormSection>

        {!editing && (
          <section
            aria-label="Head count"
            className="form-section rounded-xl border border-slate-200/90 bg-white p-4"
          >
            <Checkbox
              label="Update the Head Count (Masterlist) from This Visit"
              checked={updateCounts}
              onChange={setUpdateCounts}
            />
            {updateCounts && (
              <div className="mt-3 space-y-3">
                {!sorted.length && (
                  <p className="text-[14px] text-slate-500">
                    This farm has no livestock recorded yet. Add each species on the farm page first.
                  </p>
                )}
                {sorted.map((g) => {
                  const r = counts[g.id];
                  return (
                    <div key={g.id} className="rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <div className="text-[15px] font-medium text-slate-900">
                            {g.species}
                            {g.breed ? ` · ${g.breed}` : ''}
                          </div>
                          <div className="text-[13px] text-slate-500">
                            {g.code} · last recorded {g.count} head{g.tagged ? ` · ${g.tagged} tagged` : ''}
                          </div>
                        </div>
                        <Field label="Head Count Now" error={errors[`count-${g.id}`]} className="w-36">
                          <Input
                            type="number"
                            min={g.tagged}
                            value={r?.count ?? ''}
                            aria-label={`${g.species} head count`}
                            onChange={(e) => setCount(g.id, { count: e.target.value })}
                          />
                        </Field>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {!editing && (
          <section
            aria-label="Services given"
            className="form-section rounded-xl border border-slate-200/90 bg-white p-4"
          >
            <Checkbox
              label="Services Given During the Visit (Deworming, Check-Up, Vaccination…)"
              checked={giveServices}
              onChange={setGiveServices}
            />
            {giveServices && (
              <div className="mt-3 space-y-2">
                {errors.services && (
                  <p className="text-[13px] text-red-600" role="alert">
                    {errors.services}
                  </p>
                )}
                {!sorted.length && (
                  <p className="text-[14px] text-slate-500">This farm has no livestock recorded yet.</p>
                )}
                {sorted.map((g) => {
                  const r = services[g.id];
                  return (
                    <div
                      key={g.id}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_190px_110px_1fr] sm:items-end"
                    >
                      <div className="text-[15px] font-medium text-slate-900 sm:pb-2">
                        {g.species}
                        <span className="ml-1 text-[13px] font-normal text-slate-500">({g.count} head)</span>
                      </div>
                      <Field label="Service">
                        <Select
                          value={r?.type ?? ''}
                          aria-label={`${g.species} service`}
                          onChange={(e) => setService(g.id, { type: e.target.value as ServiceType | '' })}
                        >
                          <option value="">None</option>
                          {SERVICE_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {SERVICE_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Heads">
                        <Input
                          type="number"
                          min={1}
                          value={r?.count ?? ''}
                          disabled={!r?.type}
                          aria-label={`${g.species} heads served`}
                          onChange={(e) => setService(g.id, { count: e.target.value })}
                        />
                      </Field>
                      <Field
                        label={
                          r?.type === 'OTHER'
                            ? 'Service given'
                            : r?.type
                              ? PRODUCT_LABEL[r.type].replace(' *', '')
                              : 'Product used'
                        }
                        error={errors[`svc-${g.id}`]}
                      >
                        <ChoiceInput
                          value={r?.product ?? ''}
                          disabled={!r?.type}
                          options={r?.type === 'OTHER' ? OTHER_SERVICES : r?.type ? productsFor(r.type) : []}
                          aria-label={`${g.species} product used`}
                          onChange={(x) => setService(g.id, { product: x })}
                        />
                      </Field>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}

interface FarmForVisit {
  farm: { id: number; name: string };
  groups: VisitGroup[];
  cases: { id: number; code: string; disease: string; closed: boolean }[];
}

/**
 * "Record Field Visit" from a list page: choose the farm first, then the visit form opens with that
 * farm's livestock. `farmId` skips the choice (e.g. a farm picked on the map).
 */
export function FarmVisitLauncher({
  open,
  onOpenChange,
  farmId: presetFarm,
  defaultPurpose,
  defaultCaseId,
}: DialogProps & { farmId?: number; defaultPurpose?: VisitPurpose; defaultCaseId?: number }) {
  const { data: lookups } = useLookups();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState('');
  const [farmId, setFarmId] = useState<number | null>(null);
  useEffect(() => {
    if (open) {
      setQ('');
      setChosen('');
      setFarmId(presetFarm ?? null);
    } else setFarmId(null);
  }, [open, presetFarm]);
  const { data } = useApi<FarmForVisit>(open && farmId ? `/api/farms/${farmId}` : null);
  const farms = (lookups?.farms ?? []).filter(
    (f) => !q || `${f.code} ${f.name} ${f.barangay}`.toLowerCase().includes(q.toLowerCase()),
  );
  if (farmId && data && data.farm.id === farmId)
    return (
      <FarmVisitDialog
        open={open}
        onOpenChange={onOpenChange}
        farm={data.farm}
        groups={data.groups}
        cases={data.cases.filter((c) => !c.closed)}
        defaultPurpose={defaultPurpose}
        defaultCaseId={defaultCaseId}
      />
    );
  return (
    <Dialog
      open={open && !farmId}
      onOpenChange={onOpenChange}
      title="Record Field Visit"
      size="sm"
      guardChanges={false}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!chosen} onClick={() => setFarmId(Number(chosen))}>
            Next
          </Button>
        </>
      }
    >
      <Field label="Which farm was visited? *">
        <div>
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search farm, owner or barangay..."
            className="mb-1.5"
            aria-label="Search farm"
            autoFocus
          />
          <Select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="Farm">
            <option value="">Select farm...</option>
            {farms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · {f.barangay} ({f.code})
              </option>
            ))}
          </Select>
        </div>
      </Field>
    </Dialog>
  );
}
