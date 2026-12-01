import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  FileText,
  Home,
  ListOrdered,
  MapPin,
  PawPrint,
  Search,
  UserRound,
} from 'lucide-react';
import { forwardRef, useEffect, useState } from 'react';
import { Controller } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  BARANGAYS,
  FARM_TYPES,
  HEALTH_STATUSES,
  MIN_DATE,
  OWNER_STATUSES,
  PCIC_STATUSES,
  PCIC_APPLICATION_LABELS,
  PCIC_APPLICATION_TYPES,
  ANIMAL_PURPOSES,
  ANIMAL_PURPOSE_LABELS,
  isLargeRuminant,
  isoDate,
  SEXES,
  SPECIES,
  fmtDate,
  fmtMonth,
  isoMonth,
  farmCreateSchema,
  farmUpdateSchema,
  groupCreateSchema,
  groupUpdateSchema,
  ownerCreateSchema,
  ownerUpdateSchema,
  pcicCreateSchema,
  populationUpdateSchema,
  titleCase,
  FARM_TYPE_LABELS,
  RECORD_SOURCES,
  RECORD_SOURCE_LABELS,
  ZONES,
  breedsFor,
} from '@livestock/shared';
import { ApiError, api, isQueued } from '@/lib/api';
import {
  offerFarmLocationForCases,
  useAddressLookup,
  useApi,
  useBarangayShapes,
  useLookups,
  useResetOnOpen,
  useSave,
} from '@/lib/hooks';
import { MapView } from '@/components/MapView';
import { FormChoice } from '@/components/ChoiceInput';
import { AddressLookupHint, PinBarangayCheck, DocumentPicker, err, useZodForm } from '@/components/forms';
import { GeoBadge, GeoPhotoField, useGeoRule } from '@/components/GeoPhotoPicker';
import { FormSection } from '@/components/FormLayout';
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { useQueryClient } from '@tanstack/react-query';

interface DialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

/* ---------------- owners ---------------- */

export interface OwnerRecord {
  id: number;
  code: string;
  fullName: string;
  barangay: string;
  zone: string | null;
  street: string | null;
  contact: string | null;
  rsbsa: string | null;
  remarks: string | null;
  status: string;
  source?: string | null;
}

/** Where the office got the record: the CVO builds the masterlist from DA lists and field visits. */
// forwardRef so the form can show the saved value (react-hook-form passes a ref through register).
const SourceSelect = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function SourceSelect(props, ref) {
    return (
      <Select ref={ref} {...props}>
        <option value="">Not specified</option>
        {RECORD_SOURCES.map((s) => (
          <option key={s} value={s}>
            {RECORD_SOURCE_LABELS[s]}
          </option>
        ))}
      </Select>
    );
  },
);

/** Used by the Add Owner guide to chain the owner → farm → livestock forms. */
interface WizardProps {
  /** e.g. "Step 1 of 3", shown in the title. In a guide step the form saves quietly and shows Next. */
  step?: string;
  /** Called with the record's id (new or edited) instead of opening its page. */
  onCreated?: (id: number) => void;
  /** Shows a Back button that returns to the previous step. */
  onBack?: () => void;
}

/** Footer for the guide steps: Back, Cancel and Next (or Save on the last step). */
function StepFooter({
  formId,
  loading,
  onBack,
  onCancel,
  next,
}: {
  formId: string;
  loading: boolean;
  onBack?: () => void;
  onCancel: () => void;
  next: string;
}) {
  return (
    <>
      {onBack && (
        <Button variant="outline" onClick={onBack} className="mr-auto">
          <ChevronLeft /> Back
        </Button>
      )}
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button form={formId} type="submit" loading={loading}>
        {next}
        {next === 'Next' && <ChevronRight />}
      </Button>
    </>
  );
}

export function OwnerDialog({
  open,
  onOpenChange,
  owner,
  step,
  onCreated,
  onBack,
}: DialogProps & WizardProps & { owner?: OwnerRecord }) {
  const navigate = useNavigate();
  const editing = !!owner;
  const form = useZodForm(editing ? ownerUpdateSchema : ownerCreateSchema, {});
  const values = {
    fullName: owner?.fullName ?? '',
    barangay: owner?.barangay ?? '',
    zone: owner?.zone ?? '',
    street: owner?.street ?? '',
    contact: owner?.contact ?? '',
    rsbsa: owner?.rsbsa ?? '',
    remarks: owner?.remarks ?? '',
    source: owner?.source ?? (editing ? '' : 'FARM_VISIT'),
    confirmDuplicate: false,
    ...(editing ? { status: owner!.status } : {}),
  };
  useResetOnOpen(open, form, values as any);
  const save = useSave<any, { id: number }>(
    editing ? 'PATCH' : 'POST',
    editing ? `/api/owners/${owner!.id}` : '/api/owners',
    {
      success: step ? '' : editing ? 'Livestock owner updated.' : 'Livestock owner added to the masterlist.',
      label: (b) => `${editing ? 'Update' : 'Add'} owner ${b.fullName}`,
      form,
      onDone: (res) => {
        if (step && !isQueued(res) && onCreated)
          return onCreated(editing ? owner!.id : (res as { id: number }).id);
        onOpenChange(false);
        if (!editing && !isQueued(res)) navigate(`/owners/${(res as { id: number }).id}`);
      },
    },
  );
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        step
          ? `${step}: Livestock Owner`
          : editing
            ? `Edit Livestock Owner ${owner!.code}`
            : 'Add Livestock Owner'
      }
      footer={
        step ? (
          <StepFooter
            formId="owner-form"
            loading={save.isPending}
            onBack={onBack}
            onCancel={() => onOpenChange(false)}
            next="Next"
          />
        ) : (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button form="owner-form" type="submit" loading={save.isPending}>
              {editing ? 'Save Changes' : 'Add Owner'}
            </Button>
          </>
        )
      }
    >
      <form
        id="owner-form"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="space-y-4"
      >
        <FormSection
          icon={UserRound}
          title="Personal Information"
          description="Name, address and contact of the livestock owner."
        >
          <Field label="Full Name *" error={err(e, 'fullName')} className="sm:col-span-2">
            <Input {...form.register('fullName')} aria-invalid={!!e.fullName} autoFocus />
          </Field>
          {(String(err(e, 'fullName') ?? '').startsWith('Possible duplicate') ||
            form.watch('confirmDuplicate')) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 sm:col-span-2">
              <Checkbox
                label="This Is a Different Person — Save Anyway"
                checked={!!form.watch('confirmDuplicate')}
                onChange={(v) => {
                  form.setValue('confirmDuplicate', v as any);
                  if (v) form.clearErrors('fullName');
                }}
              />
            </div>
          )}
          <Field label="Barangay *" error={err(e, 'barangay')}>
            <Select {...form.register('barangay')} aria-invalid={!!e.barangay}>
              <option value="">Select...</option>
              {BARANGAYS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          </Field>
          <Field label="Zone / Purok" error={err(e, 'zone')}>
            <FormChoice form={form} name="zone" options={ZONES} />
          </Field>
          <Field label="Street Address" error={err(e, 'street')} className="sm:col-span-2">
            <Input {...form.register('street')} />
          </Field>
          <Field label="Contact Number" error={err(e, 'contact')}>
            <Input {...form.register('contact')} inputMode="tel" placeholder="09XX-XXX-XXXX" />
          </Field>
          <Field
            label="RSBSA Control Number"
            error={err(e, 'rsbsa')}
            hint="Registry System for Basic Sectors in Agriculture, if registered"
          >
            <Input {...form.register('rsbsa')} />
          </Field>
        </FormSection>
        <FormSection icon={FileText} title="Record" description="Where the office got this information.">
          <Field label="Source of Record" error={err(e, 'source')}>
            <SourceSelect {...form.register('source')} />
          </Field>
          {editing && !step && (
            <Field label="Status" error={err(e, 'status')}>
              <Select {...form.register('status')}>
                {OWNER_STATUSES.filter((s) => s !== 'ARCHIVED').map((s) => (
                  <option key={s} value={s}>
                    {titleCase(s)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Remarks" error={err(e, 'remarks')} className="sm:col-span-2">
            <Textarea {...form.register('remarks')} rows={3} placeholder="Optional" />
          </Field>
        </FormSection>
      </form>
    </Dialog>
  );
}

interface ArchiveCheck {
  farms: {
    id: number;
    code: string;
    name: string;
    barangay: string;
    head: number;
    tagged: number;
    blockers: string[];
  }[];
}

export function ArchiveOwnerDialog({
  open,
  onOpenChange,
  owner,
}: DialogProps & { owner: { id: number; code: string } }) {
  const { data, refetch } = useApi<ArchiveCheck>(open ? `/api/owners/${owner.id}/archive-check` : null);
  const { data: lookups } = useLookups();
  const [targets, setTargets] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const farms = data?.farms ?? [];

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      await refetch();
      qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Archive ${owner.code}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="bg-red-400 hover:bg-red-500"
            disabled={farms.length > 0 || !data}
            loading={busy === 'owner'}
            onClick={() =>
              act('owner', () => api.post(`/api/owners/${owner.id}/archive`), 'Owner archived.').then(() => {
                onOpenChange(false);
                navigate('/owners');
              })
            }
          >
            Archive Owner
          </Button>
        </>
      }
    >
      {farms.length > 0 ? (
        <>
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[15px] text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This owner still has {farms.length} active farm(s). Reassign or archive each farm before archiving
            the owner.
          </div>
          <div className="space-y-3">
            {farms.map((f) => (
              <div key={f.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="text-[15px] font-medium text-slate-900">
                      {f.code} · {f.name}
                    </div>
                    <div className="text-[13px] text-slate-500">
                      {f.barangay} · {f.head} head · {f.tagged} tagged
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={`Reassign ${f.name}`}
                      value={targets[f.id] ?? ''}
                      onChange={(e) => setTargets((t) => ({ ...t, [f.id]: e.target.value }))}
                      wrapperClassName="w-full sm:w-56"
                    >
                      <option value="">Reassign to owner...</option>
                      {lookups?.owners
                        .filter((o) => o.id !== owner.id)
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.fullName} ({o.code})
                          </option>
                        ))}
                    </Select>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!targets[f.id]}
                      loading={busy === `r${f.id}`}
                      onClick={() =>
                        act(
                          `r${f.id}`,
                          () => api.post(`/api/farms/${f.id}/reassign`, { ownerId: Number(targets[f.id]) }),
                          `${f.name} reassigned.`,
                        )
                      }
                    >
                      Reassign
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={f.blockers.length > 0}
                      loading={busy === `a${f.id}`}
                      onClick={() =>
                        act(`a${f.id}`, () => api.post(`/api/farms/${f.id}/archive`), `${f.name} archived.`)
                      }
                    >
                      Archive Farm
                    </Button>
                  </div>
                </div>
                {f.blockers.length > 0 && (
                  <div className="mt-2 text-[13px] text-slate-500">
                    Cannot archive farm: {f.blockers.join('; ')}.
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-[15px] text-slate-700">
          {data
            ? 'This owner has no active farms. Archiving hides the owner from registries; records and history are kept.'
            : 'Checking farms…'}
        </p>
      )}
    </Dialog>
  );
}

export interface PcicRecord {
  id: number;
  /** Older records only */
  policyNo: string | null;
  species: string;
  heads: number | null;
  applicationDate: string | null;
  applicationType: string;
  subsidized: boolean;
  rsbsaRef: string | null;
  /** The scanned PCIC application */
  fileKeys: string[];
  status: string;
  remarks: string | null;
  /** Tagged animals on the application. */
  animals?: { id: number; code: string; earTag: string | null }[];
}

/** One of the owner's tagged animals, offered for linking to a policy. */
export interface InsurableAnimal {
  id: number;
  code: string;
  earTag: string | null;
  species: string;
  status: string;
  farmName: string;
}

/**
 * Livestock insurance: attach the scanned PCIC Application for Livestock Mortality Insurance and note
 * its date, whether it is new or a renewal, the RSBSA subsidy and the ear tags on it.
 */
export function PcicDialog({
  open,
  onOpenChange,
  ownerId,
  policy,
  animals = [],
  rsbsa,
}: DialogProps & {
  ownerId: number;
  policy?: PcicRecord | null;
  animals?: InsurableAnimal[];
  /** The owner's RSBSA Control Number (suggested as the subsidy reference). */
  rsbsa?: string | null;
}) {
  const form = useZodForm(pcicCreateSchema, {});
  const [files, setFiles] = useState<File[]>([]);
  const [keep, setKeep] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setFiles([]);
    setKeep(policy?.fileKeys ?? []);
  }, [open, policy]);
  useResetOnOpen(open, form, {
    species: policy?.species ?? 'Cattle',
    applicationDate: policy?.applicationDate ?? isoDate(),
    applicationType: policy?.applicationType ?? 'NEW',
    subsidized: policy?.subsidized ?? false,
    rsbsaRef: policy?.rsbsaRef ?? rsbsa ?? '',
    heads: policy?.heads != null ? String(policy.heads) : '',
    status: policy?.status ?? 'ACTIVE',
    remarks: policy?.remarks ?? '',
    animalIds: (policy?.animals ?? []).map((a) => String(a.id)),
  } as any);
  // The owner's active animals of the insured species (plus any already on the application).
  const species = form.watch('species');
  const subsidized = !!form.watch('subsidized');
  const linked = new Set((policy?.animals ?? []).map((a) => a.id));
  const choices = animals.filter((a) => a.species === species && (a.status === 'ACTIVE' || linked.has(a.id)));
  const chosen = (form.watch('animalIds') || []) as string[];
  const save = useSave<any>(
    policy ? 'PATCH' : 'POST',
    policy ? `/api/owners/pcic/${policy.id}` : `/api/owners/${ownerId}/pcic`,
    {
      success: policy ? 'Insurance record updated.' : 'Insurance application attached.',
      form,
      files: () => files,
      photoField: 'fileKeys',
      onDone: () => onOpenChange(false),
    },
  );
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={policy ? 'Update insurance record' : 'Attach PCIC insurance application'}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="pcic-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="pcic-form"
        noValidate
        onSubmit={form.handleSubmit((v) =>
          save.mutate({
            ...v,
            fileKeys: keep,
            // Animals of another species (ticked before the species changed) are not sent.
            animalIds: ((v.animalIds ?? []) as number[]).filter((id) => choices.some((a) => a.id === id)),
          }),
        )}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        <Field
          label="Scanned Application Form"
          className="sm:col-span-2"
          hint="The filled-in PCIC Application for Livestock Mortality Insurance (the policy itself is issued by PCIC)."
        >
          <DocumentPicker
            files={files}
            onFilesChange={setFiles}
            existing={keep}
            onExistingChange={setKeep}
            label="Attach Scanned Form"
          />
        </Field>
        <Field label="Date of Application *" error={err(e, 'applicationDate')}>
          <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('applicationDate')} />
        </Field>
        <Field label="Application Type" error={err(e, 'applicationType')}>
          <Select {...form.register('applicationType')}>
            {PCIC_APPLICATION_TYPES.map((t) => (
              <option key={t} value={t}>
                {PCIC_APPLICATION_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Species Insured" error={err(e, 'species')}>
          <Select {...form.register('species')}>
            {SPECIES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field
          label="No. of heads"
          error={err(e, 'heads')}
          hint="Optional — the tagged animals below are counted"
        >
          <Input type="number" min={1} {...form.register('heads')} />
        </Field>
        <div className="sm:col-span-2">
          <Checkbox
            label="Premium Subsidized Through RSBSA"
            checked={subsidized}
            onChange={(v) => form.setValue('subsidized', v as any, { shouldDirty: true })}
          />
        </div>
        {subsidized && (
          <Field label="RSBSA Control No." error={err(e, 'rsbsaRef')}>
            <Input {...form.register('rsbsaRef')} />
          </Field>
        )}
        <Field label="Status" error={err(e, 'status')}>
          <Select {...form.register('status')}>
            {PCIC_STATUSES.map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Remarks" error={err(e, 'remarks')} className={subsidized ? 'sm:col-span-2' : undefined}>
          <Input {...form.register('remarks')} />
        </Field>
        <Field
          label={`Insured animals (ear tags on the form) · ${chosen.filter((id) => choices.some((a) => String(a.id) === String(id))).length} selected`}
          hint="The owner tags the animals when insuring them. Untagged heads can stay unlinked."
          error={err(e, 'animalIds')}
          className="sm:col-span-2"
        >
          {choices.length ? (
            <div className="grid max-h-44 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
              {choices.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-[14px] text-slate-700">
                  <input
                    type="checkbox"
                    value={String(a.id)}
                    className="h-4 w-4 rounded border-slate-300 accent-brand-strong"
                    {...form.register('animalIds')}
                  />
                  <span>
                    {a.earTag ?? 'No tag'}{' '}
                    <span className="text-slate-500">
                      · {a.code} · {a.farmName}
                    </span>
                    {a.status !== 'ACTIVE' && (
                      <span className="text-slate-500"> ({titleCase(a.status)})</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-2 text-[14px] text-slate-500">
              This owner has no active tagged {String(species).toLowerCase()}.
            </p>
          )}
        </Field>
      </form>
    </Dialog>
  );
}

/* ---------------- farms ---------------- */

export interface FarmEditRecord {
  id: number;
  code: string;
  name: string;
  type: string;
  barangay: string;
  zone: string | null;
  address: string | null;
  pastureArea: number | null;
  pastureLocation: string | null;
  pastureLat: number | null;
  pastureLng: number | null;
  lat: number | null;
  lng: number | null;
  remarks: string | null;
  ownerName: string;
  source?: string | null;
  photoKeys?: string[];
}

/** A lat/lng pair from form values, or null when either is blank or not a number. */
function pointOf(lat: unknown, lng: unknown) {
  return lat !== '' && lng !== '' && lat != null && lng != null && !isNaN(Number(lat)) && !isNaN(Number(lng))
    ? { lat: Number(lat), lng: Number(lng) }
    : null;
}

export function FarmDialog({
  open,
  onOpenChange,
  ownerId,
  farm,
  step,
  onCreated,
  onBack,
}: DialogProps & WizardProps & { ownerId?: number; farm?: FarmEditRecord }) {
  const navigate = useNavigate();
  const { data: lookups } = useLookups();
  const [ownerQ, setOwnerQ] = useState('');
  const editing = !!farm;
  const qc = useQueryClient();
  const form = useZodForm(editing ? farmUpdateSchema : farmCreateSchema, {});
  useResetOnOpen(open, form, {
    ...(editing ? {} : { ownerId: ownerId ? String(ownerId) : '' }),
    name: farm?.name ?? '',
    type: farm?.type ?? 'backyard',
    barangay: farm?.barangay ?? '',
    zone: farm?.zone ?? '',
    address: farm?.address ?? '',
    lat: farm?.lat ?? '',
    lng: farm?.lng ?? '',
    remarks: farm?.remarks ?? '',
    source: farm?.source ?? (editing ? '' : 'FARM_VISIT'),
  } as any);
  const geo = useAddressLookup(form, { address: 'address', barangay: 'barangay' });
  const geoRule = useGeoRule();
  const [photos, setPhotos] = useState<File[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  useEffect(() => {
    if (open) {
      setPhotos([]);
      setKept(farm?.photoKeys ?? []);
    }
  }, [open, farm]);
  // Choosing a barangay moves the map to it, so the farm is easier to pin.
  const shapes = useBarangayShapes();
  const [focusBrgy, setFocusBrgy] = useState('');
  useEffect(() => {
    if (open) {
      geo.reset();
      setFocusBrgy('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const focusArea = focusBrgy
    ? (shapes.data?.features.find((f) => f.properties?.name === focusBrgy) ?? null)
    : null;
  const barangayField = form.register('barangay');
  const save = useSave<any, { id: number }>(
    editing ? 'PATCH' : 'POST',
    editing ? `/api/farms/${farm!.id}` : '/api/farms',
    {
      success: step ? '' : editing ? 'Farm updated.' : 'Farm added to the masterlist.',
      label: (b) => `${editing ? 'Update' : 'Add'} farm ${b.name}`,
      form,
      files: () => photos,
      photoField: 'photoKeys',
      onDone: (res) => {
        if (step && !isQueued(res) && onCreated)
          return onCreated(editing ? farm!.id : (res as { id: number }).id);
        onOpenChange(false);
        if (!editing && !isQueued(res)) navigate(`/farms/${(res as { id: number }).id}`);
        if (editing && !isQueued(res))
          offerFarmLocationForCases(farm!.id, (res as { unmappedCases?: number }).unmappedCases, () =>
            qc.invalidateQueries(),
          );
      },
    },
  );
  const e = form.formState.errors;
  const point = pointOf(form.watch('lat'), form.watch('lng'));
  const owners = (lookups?.owners ?? []).filter(
    (o) => !ownerQ || `${o.fullName} ${o.code} ${o.barangay}`.toLowerCase().includes(ownerQ.toLowerCase()),
  );

  const onOwner = (id: string) => {
    form.setValue('ownerId', id);
    const o = lookups?.owners.find((x) => String(x.id) === id);
    if (o) {
      if (!form.getValues('barangay')) {
        form.setValue('barangay', o.barangay);
        setFocusBrgy(o.barangay);
      }
      if (!form.getValues('zone') && o.zone) form.setValue('zone', o.zone);
    }
  };

  const submit = form.handleSubmit((v) => save.mutate({ ...v, photoKeys: kept }));
  // The owner is already known when the farm is added from the guide or from the owner's page.
  const ownerKnown = !!step || (!editing && !!ownerId);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={step ? `${step}: Farm` : editing ? `Edit Farm ${farm!.code}` : 'Add Farm'}
      size="lg"
      footer={
        step ? (
          <StepFooter
            formId="farm-form"
            loading={save.isPending}
            onBack={onBack}
            onCancel={() => onOpenChange(false)}
            next="Next"
          />
        ) : (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button form="farm-form" type="submit" loading={save.isPending}>
              {editing ? 'Save Changes' : 'Add Farm'}
            </Button>
          </>
        )
      }
    >
      <form id="farm-form" noValidate onSubmit={submit} className="space-y-4">
        <FormSection icon={Home} title="Owner and Farm">
          {ownerKnown ? null : editing ? (
            <Field
              label="Owner"
              hint="To move this farm to another owner, use Archive on the owner's page → Reassign."
              className="sm:col-span-2"
            >
              <Input value={farm!.ownerName} disabled />
            </Field>
          ) : (
            <Field label="Owner *" error={err(e, 'ownerId')} className="sm:col-span-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={ownerQ}
                    onChange={(ev) => setOwnerQ(ev.target.value)}
                    placeholder="Search name or barangay"
                    className="pl-9"
                    aria-label="Search owner"
                  />
                </div>
                <Controller
                  control={form.control}
                  name="ownerId"
                  render={({ field }) => (
                    <Select
                      value={field.value ?? ''}
                      onChange={(ev) => onOwner(ev.target.value)}
                      aria-invalid={!!e.ownerId}
                      aria-label="Owner"
                    >
                      <option value="">Select owner...</option>
                      {owners.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.fullName} · {o.code} · {o.barangay}
                        </option>
                      ))}
                    </Select>
                  )}
                />
              </div>
            </Field>
          )}
          <Field label="Farm Name *" error={err(e, 'name')} className="sm:col-span-2">
            <Input {...form.register('name')} aria-invalid={!!e.name} />
          </Field>
          <Field
            label="Farm Scale"
            error={err(e, 'type')}
            hint="Livestock raised (piggery, goat only…) follows the species you add."
          >
            <Select {...form.register('type')}>
              {FARM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FARM_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Source of Record" error={err(e, 'source')}>
            <SourceSelect {...form.register('source')} />
          </Field>
          <Field label="Remarks" error={err(e, 'remarks')} className="sm:col-span-2">
            <Input {...form.register('remarks')} placeholder="Optional" />
          </Field>
        </FormSection>

        <FormSection
          icon={MapPin}
          title="Farm Location"
          description="Choose the barangay, then click the map to pin the farm (drag the pin to adjust). The address fills in by itself."
        >
          <Field label="Barangay *" error={err(e, 'barangay')}>
            <Select
              {...barangayField}
              onChange={(ev) => {
                barangayField.onChange(ev);
                setFocusBrgy(ev.target.value);
              }}
              aria-invalid={!!e.barangay}
            >
              <option value="">Select...</option>
              {BARANGAYS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          </Field>
          <Field label="Zone / Purok" error={err(e, 'zone')}>
            <FormChoice form={form} name="zone" options={ZONES} />
          </Field>
          <Field label="Farm Address" error={err(e, 'address')} className="sm:col-span-2">
            <Input {...form.register('address')} />
          </Field>
          <div className="sm:col-span-2">
            <MapView
              className="h-64 sm:h-72"
              pick={{
                value: point,
                onChange: (p) => {
                  form.setValue('lat', String(p.lat) as any);
                  form.setValue('lng', String(p.lng) as any);
                  geo.lookup(p.lat, p.lng);
                },
              }}
              focusArea={focusArea}
              fitKey={`${open ? 'open' : 'closed'}|${focusArea ? focusBrgy : ''}`}
            />
            <AddressLookupHint state={geo.state} onApplySuggestion={geo.applySuggestion} />
            <PinBarangayCheck
              lat={form.watch('lat')}
              lng={form.watch('lng')}
              barangay={form.watch('barangay')}
            />
          </div>
          <Field label="Latitude" error={err(e, 'lat')}>
            <Input inputMode="decimal" placeholder="Set by the map" {...form.register('lat')} />
          </Field>
          <Field label="Longitude" error={err(e, 'lng')}>
            <Input inputMode="decimal" placeholder="Set by the map" {...form.register('lng')} />
          </Field>
        </FormSection>

        <FormSection
          icon={Camera}
          title="Geotag Photos of the Farm"
          description="At the farm, take a geotag photo and tap “Use for the Farm Pin” to set its exact location."
          cols={1}
          aside={<GeoBadge />}
        >
          <GeoPhotoField
            hideLabel
            label="Geotag Photos of the Farm"
            files={photos}
            onFilesChange={setPhotos}
            existing={kept}
            onExistingChange={setKept}
            warnMeters={geoRule.warnMeters}
            title={`Farm · ${form.watch('name') || 'New farm'}`}
            farm={
              editing && farm?.lat != null
                ? { id: farm.id, name: farm.name, lat: farm.lat, lng: farm.lng }
                : null
            }
            useLocationLabel="Use for the Farm Pin"
            onUseLocation={(p) => {
              form.setValue('lat', String(+p.lat.toFixed(6)) as any, { shouldDirty: true });
              form.setValue('lng', String(+p.lng.toFixed(6)) as any, { shouldDirty: true });
              geo.lookup(p.lat, p.lng);
              toast.success(`Farm pin set from the photo${p.acc != null ? ` (±${p.acc} m)` : ''}.`);
            }}
          />
        </FormSection>
      </form>
    </Dialog>
  );
}

/* ---------------- population ---------------- */

export function GroupDialog({
  open,
  onOpenChange,
  farmId,
  step,
  onCreated,
  onBack,
}: DialogProps & WizardProps & { farmId: number }) {
  const form = useZodForm(groupCreateSchema, {});
  useResetOnOpen(open, form, {
    farmId: String(farmId),
    species: 'Pig',
    breed: '',
    sex: 'Mixed',
    reportingMonth: isoMonth(),
    count: '0',
    healthStatus: 'Healthy',
    purpose: '',
    remarks: '',
  } as any);
  const save = useSave<any>('POST', '/api/population/groups', {
    success: step ? '' : 'Livestock added to the farm.',
    label: (b) => `Add ${b.species} group`,
    form,
    onDone: (res) => {
      if (onCreated) return onCreated(isQueued(res) ? 0 : (res as { id: number }).id);
      onOpenChange(false);
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${step ? `${step}: ` : ''}Add Livestock (Species and Head Count)`}
      footer={
        step ? (
          <StepFooter
            formId="group-form"
            loading={save.isPending}
            onBack={onBack}
            onCancel={() => onOpenChange(false)}
            next="Save"
          />
        ) : (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button form="group-form" type="submit" loading={save.isPending}>
              Add Livestock
            </Button>
          </>
        )
      }
    >
      <form
        id="group-form"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="space-y-4"
      >
        <FormSection icon={PawPrint} title="Kind of Livestock">
          <Field label="Species" error={err(e, 'species')}>
            <Select {...form.register('species')}>
              {SPECIES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          <Field label="Breed" error={err(e, 'breed')}>
            <FormChoice form={form} name="breed" options={breedsFor(form.watch('species'))} />
          </Field>
          <Field label="Sex" error={err(e, 'sex')}>
            <Select {...form.register('sex')}>
              {SEXES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          {isLargeRuminant(form.watch('species') ?? '') && (
            <Field
              label="Purpose"
              error={err(e, 'purpose')}
              hint="Cattle and carabao (as on the PCIC application)"
            >
              <Select {...form.register('purpose')}>
                <option value="">Not set</option>
                {ANIMAL_PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {ANIMAL_PURPOSE_LABELS[p]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FormSection>
        <FormSection icon={ListOrdered} title="Head Count">
          <Field
            label="Month Counted"
            error={err(e, 'reportingMonth')}
            hint="Month the head count was taken (field visit or DA list)."
          >
            <Input
              type="month"
              min={MIN_DATE.slice(0, 7)}
              max={isoMonth()}
              {...form.register('reportingMonth')}
            />
          </Field>
          <Field label="Head Count *" error={err(e, 'count')}>
            <Input type="number" min={0} {...form.register('count')} />
          </Field>
          <Field label="Health Status" error={err(e, 'healthStatus')}>
            <Select {...form.register('healthStatus')}>
              {HEALTH_STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          <Field label="Remarks" error={err(e, 'remarks')}>
            <Input {...form.register('remarks')} placeholder="Optional" />
          </Field>
        </FormSection>
      </form>
    </Dialog>
  );
}

export interface GroupRow {
  id: number;
  code: string;
  species: string;
  breed: string | null;
  sex: string;
  count: number;
  tagged: number;
}

export function PopulationUpdateDialog({
  open,
  onOpenChange,
  farm,
  groups,
  prefill,
  note,
  onSaved,
}: DialogProps & {
  farm: { id: number; name: string };
  groups: GroupRow[];
  /** Suggested new counts (e.g. after deaths in a disease case); staff review before saving. */
  prefill?: Record<number, { count: number; reason: string }>;
  note?: string;
  onSaved?: () => void;
}) {
  const form = useZodForm(populationUpdateSchema, {});
  useResetOnOpen(open, form, {
    farmId: String(farm.id),
    month: isoMonth(),
    entries: groups.map((g) => ({
      groupId: String(g.id),
      count: String(prefill?.[g.id]?.count ?? g.count),
      reason: prefill?.[g.id]?.reason ?? '',
    })),
  } as any);
  const save = useSave<any>('POST', '/api/population/updates', {
    success: `Population for ${farm.name} saved.`,
    label: () => `Population update — ${farm.name}`,
    form,
    onDone: () => {
      onOpenChange(false);
      onSaved?.();
    },
  });
  const e = form.formState.errors as any;
  const entries = form.watch('entries') ?? [];
  const month = form.watch('month');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Update Head Count — ${farm.name}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="pop-form" type="submit" loading={save.isPending} disabled={!groups.length}>
            Save Head Count
          </Button>
        </>
      }
    >
      <form
        id="pop-form"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="space-y-3"
      >
        {note && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[14px] text-slate-700">
            {note}
          </p>
        )}
        <Field label="Reporting Month" error={e.month?.message} className="w-full sm:w-48">
          <Input type="month" min={MIN_DATE.slice(0, 7)} max={isoMonth()} {...form.register('month')} />
        </Field>
        {!groups.length && (
          <p className="text-sm text-slate-500">
            This farm has no livestock recorded yet. Add a species first.
          </p>
        )}
        {groups.map((g, i) => {
          const val = Number(entries[i]?.count ?? g.count);
          const diff = isNaN(val) ? 0 : val - g.count;
          return (
            <div
              key={g.id}
              className="rounded-xl border border-slate-200 bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:px-4"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[15px] font-medium text-slate-900">
                    {g.species}
                    {g.breed ? ` · ${g.breed}` : ''}
                  </div>
                  <div className="text-[13px] text-slate-500">
                    {g.code} · last recorded {g.count} head
                    {g.tagged ? ` · ${g.tagged} tagged` : ''}
                  </div>
                </div>
                <div className="flex items-end gap-3">
                  <Field label="Reason (Optional)" className="w-44">
                    <Input
                      placeholder="births +3, deaths −1"
                      {...form.register(`entries.${i}.reason` as const)}
                    />
                  </Field>
                  <Field label="Head Count" error={e.entries?.[i]?.count?.message} className="w-28">
                    <Input
                      type="number"
                      min={g.tagged}
                      {...form.register(`entries.${i}.count` as const)}
                      aria-label={`${g.code} count`}
                    />
                  </Field>
                  <span
                    className={`w-10 pb-2.5 text-right text-[14px] ${diff > 0 ? 'text-brand-strong' : diff < 0 ? 'text-red-600' : 'text-slate-400'}`}
                  >
                    {diff > 0 ? `+${diff}` : diff}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
        <p className="text-[13px] leading-relaxed text-slate-400">
          Change is measured against the previous month's value. Re-saving a month that already has an update
          amends it (the earlier entry is kept as "superseded" and never added again). Reasons use signed
          quantities (e.g. births +3, deaths −1). Animals registered with ID tags are counted within their
          group.{month ? ` Reporting for ${fmtMonth(month)}.` : ''}
        </p>
      </form>
    </Dialog>
  );
}

/** Fix a group's details. Species and head count are not edited here (counts change through monthly updates). */
export function GroupEditDialog({
  open,
  onOpenChange,
  group,
}: DialogProps & {
  group: {
    id: number;
    code: string;
    species: string;
    breed: string | null;
    sex: string;
    healthStatus: string;
    purpose?: string | null;
    remarks?: string | null;
  } | null;
}) {
  const form = useZodForm(groupUpdateSchema, {});
  useResetOnOpen(open, form, {
    breed: group?.breed ?? '',
    sex: group?.sex ?? 'Mixed',
    healthStatus: group?.healthStatus ?? 'Healthy',
    purpose: group?.purpose ?? '',
    remarks: group?.remarks ?? '',
  } as any);
  const save = useSave<any>('PATCH', `/api/population/groups/${group?.id}`, {
    success: 'Group updated.',
    label: () => `Update group ${group?.code}`,
    form,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  if (!group) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${group.code} · ${group.species}`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="group-edit-form" type="submit" loading={save.isPending}>
            Save Changes
          </Button>
        </>
      }
    >
      <form
        id="group-edit-form"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        <Field label="Breed" error={err(e, 'breed')}>
          <FormChoice form={form} name="breed" options={breedsFor(group.species)} />
        </Field>
        <Field label="Sex" error={err(e, 'sex')}>
          <Select {...form.register('sex')}>
            {SEXES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Health Status" error={err(e, 'healthStatus')}>
          <Select {...form.register('healthStatus')}>
            {HEALTH_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        {isLargeRuminant(group.species) && (
          <Field label="Purpose" error={err(e, 'purpose')}>
            <Select {...form.register('purpose')}>
              <option value="">Not set</option>
              {ANIMAL_PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {ANIMAL_PURPOSE_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Remarks" error={err(e, 'remarks')} className="sm:col-span-2">
          <Input {...form.register('remarks')} />
        </Field>
        <p className="text-[13px] text-slate-400 sm:col-span-2">
          To change the head count, use Update population. A group can be archived once its count is 0.
        </p>
      </form>
    </Dialog>
  );
}

interface GroupActivityItem {
  key: string;
  at: string;
  date: string | null;
  kind: 'count' | 'service' | 'edit';
  title: string;
  detail: string | null;
  by: string | null;
}

/** Activity log of one livestock group: head count changes, services and edits, newest first. */
export function GroupActivityDialog({
  open,
  onOpenChange,
  group,
}: DialogProps & { group: { id: number; code: string; species: string } | null }) {
  const { data, isLoading } = useApi<GroupActivityItem[]>(
    open && group ? `/api/population/groups/${group.id}/activity` : null,
  );
  const tag = { count: 'Head count', service: 'Service', edit: 'Record' } as const;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={group ? `Activity Log — ${group.code} · ${group.species}` : 'Activity Log'}
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      {isLoading ? (
        <p className="text-[14px] text-slate-500">Loading…</p>
      ) : data?.length ? (
        <ol className="relative max-h-[60vh] overflow-y-auto pr-1">
          {data.map((it, i) => (
            <li key={it.key} className="relative pb-4 pl-6 last:pb-1">
              {i < data.length - 1 && <span className="absolute left-[4px] top-3 h-full w-px bg-slate-200" />}
              <span className="absolute left-0 top-[7px] h-[9px] w-[9px] rounded-full bg-brand-dark" />
              <div className="text-[13px] text-slate-400">
                {it.kind === 'count' && it.date ? fmtMonth(it.date) : fmtDate(it.date)}
                {it.by ? ` · ${it.by}` : ''}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-slate-900">
                {it.title}
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-normal text-slate-700">
                  {tag[it.kind]}
                </span>
              </div>
              {it.detail && <div className="text-[14px] text-slate-600">{it.detail}</div>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[14px] text-slate-500">Nothing recorded for this group yet.</p>
      )}
    </Dialog>
  );
}
