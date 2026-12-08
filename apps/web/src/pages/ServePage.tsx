import {
  AlertTriangle,
  Camera,
  ListChecks,
  Package,
  ScanLine,
  Stethoscope,
  UserRound,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { toast } from 'sonner';
import {
  LARGE_RUMINANT_SERVICES,
  MIN_DATE,
  PD_RESULTS,
  PD_RESULT_LABELS,
  SERVICE_TYPE_LABELS,
  fmtDate,
  isoDate,
  type ServiceType,
} from '@livestock/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLookups, useSave } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { FormChoice, useStaffNames } from '@/components/ChoiceInput';
import { FormSection } from '@/components/FormLayout';
import { GeoBadge, GeoPhotoField, checkGeoPhoto, useGeoRule } from '@/components/GeoPhotoPicker';
import { ScanAnswer, ScanBox, type ScanResult } from '@/components/ScanTag';
import { err, useZodForm } from '@/components/forms';
import { PageHeader } from '@/components/page';
import { Badge, Button, Card, CardHeader, Field, Input, Select } from '@/components/ui';
import { PRODUCT_LABEL, ServiceTypePicker, productsFor } from '@/dialogs/services';

interface ServeStatus {
  animal: {
    id: number;
    code: string;
    earTag: string | null;
    chip: string | null;
    species: string;
    sex: string;
    status: string;
    farmId: number;
    farmName: string;
    barangay: string;
    ownerName: string;
    ownerContact: string | null;
    largeRuminant: boolean;
  };
  due: {
    id: number;
    serviceType: string;
    label: string;
    nextDate: string;
    overdue: boolean;
    dueSoon: boolean;
  }[];
  lastDeworming: string | null;
  lastVaccination: { date: string; vaccine: string | null } | null;
  history: { id: number; date: string; label: string; forWhole: boolean; by: string | null }[];
}

// The server checks every field (the same rules as the Record Service form).
const looseSchema = z.object({}).passthrough();

/**
 * Scan & Serve (Service Availment): scan each animal getting the service, see what it is due for,
 * then record the service once for all of them. Every animal gets its own record.
 */
export function ServePage() {
  const { user, canEdit } = useAuth();
  const [list, setList] = useState<ServeStatus[]>([]);
  const [answer, setAnswer] = useState<ScanResult | null>(null);
  const [find, setFind] = useState('');
  const { data: lookups } = useLookups();
  const staff = useStaffNames();
  const geo = useGeoRule();
  const [photos, setPhotos] = useState<File[]>([]);
  const form = useZodForm(looseSchema, {
    serviceType: 'VACCINATION',
    vaccine: '',
    serviceOther: '',
    result: '',
    date: isoDate(),
    nextDate: '',
    doseNumber: '1',
    batch: '',
    administeredBy: user?.name ?? '',
    remarks: '',
  });
  const type = (form.watch('serviceType') ?? 'VACCINATION') as ServiceType;
  const isVax = type === 'VACCINATION';
  const e = form.formState.errors;

  const add = async (id: number) => {
    if (list.some((x) => x.animal.id === id)) {
      toast.info('Already on the list.');
      return;
    }
    try {
      const st = await api.get<ServeStatus>(`/api/serve/animal/${id}`);
      if (st.animal.status !== 'ACTIVE') {
        toast.error(
          `${st.animal.code} is recorded as ${st.animal.status.toLowerCase()}; it cannot be served.`,
        );
        return;
      }
      // Two quick scans of the same tag: keep it once.
      setList((l) => (l.some((x) => x.animal.id === st.animal.id) ? l : [st, ...l]));
      setAnswer(null);
      setFind('');
    } catch {
      toast.error('Could not open the animal. Check the connection and try again.');
    }
  };

  const save = useSave<any, { saved: number; supplyWarning?: string | null }>('POST', '/api/serve/batch', {
    success: '',
    form,
    files: () => photos,
    photoField: 'photoKeys',
    offline: false,
    label: () => `${SERVICE_TYPE_LABELS[type]} for ${list.length} animal(s)`,
    onDone: (r) => {
      const res = r as { saved: number; supplyWarning?: string | null };
      const n = res.saved;
      toast.success(`${SERVICE_TYPE_LABELS[type]} recorded for ${n} animal${n === 1 ? '' : 's'}.`);
      if (res.supplyWarning) toast.warning(res.supplyWarning, { duration: 10000 });
      setList([]);
      setPhotos([]);
      form.setValue('remarks', '');
    },
  });

  const wrongSpecies = LARGE_RUMINANT_SERVICES.includes(type)
    ? list.filter((x) => !x.animal.largeRuminant)
    : [];
  const matches = useMemo(() => {
    const q = find.trim().toLowerCase();
    if (q.length < 2) return [];
    const farms = new Map((lookups?.farms ?? []).map((f) => [f.id, f.name]));
    return (lookups?.animals ?? [])
      .filter((a) =>
        `${a.code} ${a.earTag ?? ''} ${a.species} ${farms.get(a.farmId) ?? ''}`.toLowerCase().includes(q),
      )
      .slice(0, 6)
      .map((a) => ({ ...a, farmName: farms.get(a.farmId) ?? '' }));
  }, [find, lookups]);
  // Animals due for the chosen service (helps pick the vaccine and the next date).
  const dueForType = list.flatMap((x) => x.due.filter((d) => d.serviceType === type));

  return (
    <div>
      <PageHeader
        title="Scan & Serve"
        subtitle="Scan each animal getting the service, check what it is due for, then record the service once for all of them."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start">
        <Card>
          <CardHeader title={`1. Scan the Animals${list.length ? ` (${list.length})` : ''}`} />
          <div className="space-y-3 p-4">
            <ScanBox
              purpose="SERVICE"
              onResult={(r) => {
                if (r.found === 'animal' && r.animal) void add(r.animal.id);
                else setAnswer(r);
              }}
            />
            {answer && <ScanAnswer r={answer} />}
            <details className="rounded-lg border border-slate-200 px-3 py-2">
              <summary className="cursor-pointer text-[14px] font-medium text-slate-700">
                No chip or tag? Find the animal by its ID, ear tag or farm
              </summary>
              <Input
                className="mt-2"
                value={find}
                onChange={(ev) => setFind(ev.target.value)}
                placeholder="e.g. NC-C-0001, ET-2401 or the farm name"
                aria-label="Find an animal"
              />
              {matches.length > 0 && (
                <ul className="mt-2 divide-y divide-slate-100">
                  {matches.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2 py-1.5 text-[14px]">
                      <span>
                        {m.code} · {m.species}
                        {m.earTag ? ` · ${m.earTag}` : ''} ·{' '}
                        <span className="text-slate-500">{m.farmName}</span>
                      </span>
                      <Button size="xs" variant="outline" onClick={() => void add(m.id)}>
                        Add
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </details>
            {list.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-6 text-center text-[14px] text-slate-500">
                <ScanLine className="mx-auto mb-1 h-6 w-6 text-slate-400" />
                Scanned animals appear here.
              </p>
            ) : (
              <ul className="space-y-2">
                {list.map((x) => (
                  <li key={x.animal.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link to={`/animals/${x.animal.id}`} className="link font-semibold">
                          {x.animal.code}
                        </Link>{' '}
                        <span className="text-slate-600">
                          · {x.animal.species} ({x.animal.sex})
                        </span>
                        <p className="text-[13.5px] text-slate-600">
                          {x.animal.ownerName} · {x.animal.farmName} · {x.animal.barangay}
                        </p>
                        {x.animal.chip && (
                          <p className="font-mono text-[12.5px] text-slate-500">Chip {x.animal.chip}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${x.animal.code} from the list`}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        onClick={() => setList((l) => l.filter((y) => y.animal.id !== x.animal.id))}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[12.5px]">
                      {x.due.slice(0, 3).map((d) => (
                        <Badge key={d.id} tone={d.overdue ? 'red' : d.dueSoon ? 'amber' : 'slate'}>
                          {d.overdue ? 'Overdue' : 'Due'}: {d.label} · {fmtDate(d.nextDate)}
                        </Badge>
                      ))}
                      <Badge tone="slate">
                        Last deworming: {x.lastDeworming ? fmtDate(x.lastDeworming) : 'none on record'}
                      </Badge>
                      {x.lastVaccination && (
                        <Badge tone="slate">
                          Last vaccine: {x.lastVaccination.vaccine ?? 'vaccination'} ·{' '}
                          {fmtDate(x.lastVaccination.date)}
                        </Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card className={cn(!list.length && 'opacity-60')}>
          <CardHeader title="2. Record the Service" />
          <form
            noValidate
            className="space-y-4 p-4"
            onSubmit={form.handleSubmit((v) => {
              if (!list.length) {
                toast.error('Scan at least one animal first.');
                return;
              }
              if (wrongSpecies.length) {
                toast.error(
                  `${SERVICE_TYPE_LABELS[type]} is for cattle and carabao. Remove ${wrongSpecies.map((x) => x.animal.code).join(', ')}.`,
                );
                return;
              }
              if (!checkGeoPhoto(form, geo.required, photos.length, 'this service')) return;
              save.mutate({
                ...v,
                animalIds: list.map((x) => x.animal.id),
                photoKeys: [],
                ...(isVax ? {} : { doseNumber: 1, batch: null }),
              });
            })}
          >
            <fieldset disabled={!canEdit || !list.length} className="space-y-4">
              <FormSection icon={Stethoscope} title="Service">
                <Field label="Service *">
                  <ServiceTypePicker
                    value={type}
                    onChange={(t) => form.setValue('serviceType', t as any, { shouldDirty: true })}
                  />
                </Field>
                <Field label="Date Given *" error={err(e, 'date')}>
                  <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
                </Field>
                {type === 'OTHER' && (
                  <Field label="Service Given *" error={err(e, 'serviceOther')}>
                    <Input {...form.register('serviceOther')} />
                  </Field>
                )}
                {type === 'PREGNANCY_DIAGNOSIS' && (
                  <Field label="Result *" error={err(e, 'result')}>
                    <Select {...form.register('result')}>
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
              {wrongSpecies.length > 0 && (
                <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[13.5px] text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {SERVICE_TYPE_LABELS[type]} is for cattle and carabao. Remove{' '}
                  {wrongSpecies.map((x) => x.animal.code).join(', ')} from the list.
                </p>
              )}
              <FormSection icon={Package} title="Product and Next Schedule">
                <Field label={PRODUCT_LABEL[type]} error={err(e, 'vaccine')}>
                  <FormChoice form={form} name="vaccine" options={productsFor(type)} invalid={!!e.vaccine} />
                </Field>
                <Field
                  label={isVax ? 'Next Dose' : `Next ${SERVICE_TYPE_LABELS[type]}`}
                  error={err(e, 'nextDate')}
                  hint={
                    dueForType.length
                      ? `${dueForType.length} of the scanned animals ${dueForType.length === 1 ? 'is' : 'are'} due for this. Optional — adds a reminder.`
                      : 'Optional — adds a reminder'
                  }
                >
                  <Input type="date" min={form.watch('date') || isoDate()} {...form.register('nextDate')} />
                </Field>
                {isVax && (
                  <>
                    <Field label="Dose Number" error={err(e, 'doseNumber')}>
                      <Input type="number" min={1} {...form.register('doseNumber')} />
                    </Field>
                    <Field label="Batch / Lot No." error={err(e, 'batch')}>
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
              <FormSection
                icon={Camera}
                title="Geotag Photos"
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
                  title={`${SERVICE_TYPE_LABELS[type]} · Scan & Serve`}
                  farm={null}
                />
              </FormSection>
            </fieldset>
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <p className="flex items-center gap-1.5 text-[13.5px] text-slate-600">
                <ListChecks className="h-4 w-4" /> One record is saved for each animal.
              </p>
              <Button type="submit" loading={save.isPending} disabled={!canEdit || !list.length}>
                Save for {list.length || 0} Animal{list.length === 1 ? '' : 's'}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
