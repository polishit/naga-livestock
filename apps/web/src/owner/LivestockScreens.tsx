import { Camera, CheckCircle2, Loader2, QrCode, ScanLine, Search, Tag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SPECIES, animalClaimSchema, breedsFor, fmtDate, scanCode } from '@livestock/shared';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { cn, fileUrl } from '@/lib/utils';
import { PhotoPicker, err, useZodForm } from '@/components/forms';
import { Badge, Button, Field, Input, Select, Textarea } from '@/components/ui';
import { CameraScanner, QrCard, QrImage } from '@/components/Qr';
import { Loading } from '@/components/page';
import { Panel, Screen, SectionTitle, big, uploadAll, useSubmit } from './kit';
import { useHome } from './OwnerApp';

interface MyAnimal {
  id: number;
  code: string;
  qrCode: string;
  earTag: string | null;
  chip: string | null;
  species: string;
  sex: string;
  breed: string | null;
  estimatedAge: string | null;
  markings: string | null;
  status: string;
  photoKeys: string[];
  farmId: number;
  farmName: string;
}
interface MyClaim {
  id: number;
  code: string;
  tagCode: string;
  species: string;
  sex: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  statusLabel: string;
  reason: string | null;
  farmName: string;
  animalId: number | null;
  createdAt: string;
}
interface ScanAnswer {
  found: 'mine' | 'blank' | 'claimed' | 'other' | 'none' | 'me';
  animalId?: number;
  code?: string;
  message?: string;
}

/** My Livestock: every tagged animal with its QR, scanning a tag, and registering an animal. */
export function LivestockRoutes() {
  return (
    <Routes>
      <Route index element={<MyLivestockScreen />} />
      <Route path="register" element={<ClaimForm />} />
      <Route path=":id" element={<MyAnimalScreen />} />
    </Routes>
  );
}

/** The owner's scan box: camera for QR tags, or type the number on the tag. */
function OwnerScanBox({ onAnswer }: { onAnswer: (a: ScanAnswer, code: string) => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (raw?: string) => {
    const q = (raw ?? value).trim();
    if (!q || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const a = await api.get<ScanAnswer>(`/api/my/scan?q=${encodeURIComponent(q)}`);
      onAnswer(a, scanCode(q));
      setValue('');
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not check the tag. Check your connection.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button className={cn(big, 'w-full')} onClick={() => setCamera(true)}>
        <Camera /> Scan a Tag With the Camera
      </Button>
      <div className="flex gap-2">
        <Input
          className={cn(big, 'flex-1 font-mono placeholder:font-sans')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void run();
            }
          }}
          placeholder="Or type the tag number"
          aria-label="Tag number"
          autoComplete="off"
        />
        <Button variant="outline" className={big} onClick={() => void run()} disabled={!value.trim() || busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />}
        </Button>
      </div>
      {problem && <p className="text-[14px] text-red-600">{problem}</p>}
      <CameraScanner
        open={camera}
        onOpenChange={setCamera}
        onCode={(t) => void run(t)}
        title="Scan the Tag"
      />
    </div>
  );
}

function useScanAnswer() {
  const navigate = useNavigate();
  const [message, setMessage] = useState<string | null>(null);
  const handle = (a: ScanAnswer) => {
    setMessage(null);
    if (a.found === 'mine' && a.animalId) navigate(`/app/livestock/${a.animalId}`);
    else if (a.found === 'blank' && a.code)
      navigate(`/app/livestock/register?tag=${encodeURIComponent(a.code)}`);
    else if (a.found === 'me') navigate('/app/more/profile');
    else setMessage(a.message ?? 'This tag is not one of your animals.');
  };
  return { message, handle };
}

function MyLivestockScreen() {
  const { data, isLoading } = useApi<{ animals: MyAnimal[]; claims: MyClaim[] }>('/api/my/livestock');
  const home = useHome();
  const verified = home.data?.owner.status === 'ACTIVE';
  const { message, handle } = useScanAnswer();
  const { busy, run } = useSubmit();
  const pending = data?.claims.filter((c) => c.status === 'PENDING') ?? [];
  const recent = data?.claims.filter((c) => c.status !== 'PENDING').slice(0, 5) ?? [];
  return (
    <Screen title="My Livestock" sub="Animals with a tag from the City Veterinary Office">
      <Panel tone="blue">
        <h2 className="mb-1 flex items-center gap-2 text-[17px] font-semibold">
          <ScanLine className="h-5 w-5" /> Scan a Tag
        </h2>
        <p className="mb-3 text-[14px] text-slate-600">
          Scan your animal&apos;s tag to see its record. Scan a new blank tag from the office to register an
          animal.
        </p>
        {verified ? (
          <OwnerScanBox onAnswer={(a) => handle(a)} />
        ) : (
          <p className="text-[14px] text-slate-700">
            You can scan tags once the office verifies your registration.
          </p>
        )}
        {message && (
          <p className="mt-2 rounded-lg bg-white px-3 py-2 text-[14.5px] text-slate-800">{message}</p>
        )}
      </Panel>

      {pending.length > 0 && (
        <div>
          <SectionTitle>Waiting for the Office</SectionTitle>
          <div className="space-y-2">
            {pending.map((c) => (
              <Panel key={c.id} tone="amber">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[16px]">
                    {c.species} ({c.sex}) · <span className="font-mono">{c.tagCode}</span>
                  </b>
                  <Badge tone="amber">{c.statusLabel}</Badge>
                </div>
                <p className="text-[14px] text-slate-600">
                  {c.code} · {c.farmName} · sent {fmtDate(c.createdAt)}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Cancel this registration?'))
                      void run(null, () => api.post(`/api/my/claims/${c.id}/cancel`), 'Cancelled.');
                  }}
                >
                  Cancel
                </Button>
              </Panel>
            ))}
          </div>
        </div>
      )}

      <div>
        <SectionTitle>My Tagged Animals</SectionTitle>
        {isLoading ? (
          <Loading />
        ) : !data?.animals.length ? (
          <p className="text-[15px] text-slate-500">
            No tagged animals yet. The office tags cattle, carabao and breeders, or scan a blank tag above.
          </p>
        ) : (
          <div className="space-y-2">
            {data.animals.map((a) => (
              <Link
                key={a.id}
                to={`/app/livestock/${a.id}`}
                className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 active:bg-slate-50"
              >
                {a.photoKeys[0] ? (
                  <img
                    src={fileUrl(a.photoKeys[0])!}
                    alt=""
                    className="h-14 w-14 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <QrImage code={a.qrCode} size={56} className="shrink-0" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-medium">
                    {a.species} ({a.sex}){a.breed ? ` · ${a.breed}` : ''}
                  </span>
                  <span className="block text-[14px] text-slate-500">
                    {a.qrCode} · {a.farmName}
                  </span>
                </span>
                {a.status === 'MISSING' && <Badge tone="amber">Missing</Badge>}
                <QrCode className="h-5 w-5 shrink-0 text-slate-400" />
              </Link>
            ))}
          </div>
        )}
      </div>

      {recent.length > 0 && (
        <div>
          <SectionTitle>Past Registrations</SectionTitle>
          <div className="space-y-2">
            {recent.map((c) => (
              <Panel key={c.id} tone={c.status === 'REJECTED' ? 'red' : undefined}>
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[15px]">
                    {c.species} · <span className="font-mono">{c.tagCode}</span>
                  </b>
                  <Badge tone={c.status === 'APPROVED' ? 'green' : c.status === 'REJECTED' ? 'red' : 'slate'}>
                    {c.statusLabel}
                  </Badge>
                </div>
                {c.reason && <p className="text-[14px] text-slate-700">{c.reason}</p>}
              </Panel>
            ))}
          </div>
        </div>
      )}
    </Screen>
  );
}

interface MyAnimalDetail extends MyAnimal {
  toConfirm: {
    id: number;
    code: string;
    status: string;
    serviceLabel: string;
    scheduledDate: string | null;
  }[];
  services: {
    id: number;
    date: string;
    typeLabel: string;
    product: string | null;
    doseNumber: number;
    nextDate: string | null;
  }[];
}

function MyAnimalScreen() {
  const { id } = useParams();
  const { data, isLoading, error } = useApi<MyAnimalDetail>(`/api/my/livestock/${id}`);
  const { busy, run } = useSubmit();
  if (isLoading) return <Loading />;
  if (error || !data)
    return (
      <Screen title="Animal" back="/app/livestock">
        <Panel tone="red">
          {error instanceof ApiError ? error.message : 'This animal was not found among your animals.'}
        </Panel>
      </Screen>
    );
  return (
    <Screen
      title={`${data.species} (${data.sex})`}
      back="/app/livestock"
      sub={`${data.code} · ${data.farmName}`}
    >
      {data.status === 'MISSING' && <Panel tone="amber">This animal is reported missing.</Panel>}
      {data.toConfirm.map((r) => (
        <Panel key={r.id} tone="green">
          <p className="text-[15.5px] font-semibold">
            {r.serviceLabel} {r.status === 'DONE' ? 'is completed' : 'is today'} ({r.code})
          </p>
          <p className="mb-2 text-[14px] text-slate-700">Did you receive the service? Tap to confirm.</p>
          <Button
            className={cn(big, 'w-full')}
            loading={busy}
            onClick={() =>
              void run(
                null,
                () => api.post(`/api/my/service-requests/${r.id}/confirm`),
                'Thank you. Confirmed.',
              )
            }
          >
            <CheckCircle2 /> Confirm Service Received
          </Button>
        </Panel>
      ))}
      <Panel>
        <QrCard
          code={data.qrCode}
          caption="Show this at the office or during a drive, or print it if the tag is lost."
          fileName={data.code}
        />
      </Panel>
      <Panel>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[15px]">
          <dt className="text-slate-500">Animal ID</dt>
          <dd>{data.code}</dd>
          <dt className="text-slate-500">Ear tag</dt>
          <dd>{data.earTag ?? '—'}</dd>
          <dt className="text-slate-500">RFID chip</dt>
          <dd className="font-mono">{data.chip ?? 'None yet'}</dd>
          <dt className="text-slate-500">Breed</dt>
          <dd>{data.breed ?? '—'}</dd>
          <dt className="text-slate-500">Age</dt>
          <dd>{data.estimatedAge ?? '—'}</dd>
          <dt className="text-slate-500">Markings</dt>
          <dd>{data.markings ?? '—'}</dd>
        </dl>
      </Panel>
      <div>
        <SectionTitle>Services Received</SectionTitle>
        {!data.services.length ? (
          <p className="text-[15px] text-slate-500">No services recorded for this animal yet.</p>
        ) : (
          <div className="space-y-2">
            {data.services.map((s) => (
              <Panel key={s.id}>
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[15.5px]">{s.typeLabel}</b>
                  <span className="text-[14px] text-slate-500">{fmtDate(s.date)}</span>
                </div>
                <p className="text-[14px] text-slate-600">
                  {[s.product, s.doseNumber > 1 ? `dose ${s.doseNumber}` : null]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                  {s.nextDate ? ` · next on ${fmtDate(s.nextDate)}` : ''}
                </p>
              </Panel>
            ))}
          </div>
        )}
      </div>
    </Screen>
  );
}

/** Register an animal with a blank tag from the office: the office checks it before it is recorded. */
function ClaimForm() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const home = useHome();
  const farms = (home.data?.farms ?? []).filter((f) => f.status === 'VERIFIED');
  const [photos, setPhotos] = useState<File[]>([]);
  const [camera, setCamera] = useState(false);
  const { busy, run } = useSubmit();
  const form = useZodForm(animalClaimSchema, {
    tagCode: params.get('tag') ?? '',
    farmId: '',
    species: '',
    sex: '',
    breed: '',
    estimatedAge: '',
    markings: '',
  } as any);
  const e = form.formState.errors;
  const species = form.watch('species') as string;
  const farmId = form.watch('farmId') as unknown as string;
  useEffect(() => {
    if (farms.length === 1 && !farmId) form.setValue('farmId', String(farms[0].id) as any);
  }, [farms, farmId, form]);
  const farm = farms.find((f) => String(f.id) === String(farmId));
  const kinds = farm?.livestock.length
    ? [...new Set([...farm.livestock.map((l) => l.species)])]
    : [...SPECIES];
  const breeds = breedsFor(species || null);
  return (
    <Screen
      title="Register an Animal"
      back="/app/livestock"
      sub="With a blank tag from the City Veterinary Office"
    >
      <Panel>
        <form
          noValidate
          className="space-y-3"
          onSubmit={form.handleSubmit(async (v) => {
            const ok = await run(
              form,
              async () => {
                const photoKeys = photos.length ? await uploadAll(photos, 'animals') : [];
                await api.post('/api/my/claims', { ...v, photoKeys });
              },
              'Sent. The office will check it and tell you.',
            );
            if (ok) navigate('/app/livestock');
          })}
        >
          <Field
            label="Tag Number *"
            htmlFor="claim-tag"
            error={err(e, 'tagCode')}
            hint="Scan the tag or type the number under the QR code."
          >
            <div className="flex gap-2">
              <Input
                id="claim-tag"
                className={cn(big, 'flex-1 font-mono uppercase')}
                {...form.register('tagCode', {
                  setValueAs: (x: string) => scanCode(x),
                })}
                placeholder="QT-000001"
              />
              <Button
                type="button"
                variant="outline"
                className={big}
                onClick={() => setCamera(true)}
                aria-label="Scan the tag"
              >
                <Camera />
              </Button>
            </div>
          </Field>
          <Field label="Farm *" error={err(e, 'farmId')}>
            <Select className={big} {...form.register('farmId')}>
              <option value="">Select…</option>
              {farms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Animal *" error={err(e, 'species')}>
              <Select className={big} {...form.register('species')}>
                <option value="">Select…</option>
                {kinds.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label="Sex *" error={err(e, 'sex')}>
              <Select className={big} {...form.register('sex')}>
                <option value="">Select…</option>
                <option>Female</option>
                <option>Male</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Breed" error={err(e, 'breed')}>
              <Select className={big} {...form.register('breed')} disabled={!species}>
                <option value="">Not sure</option>
                {breeds.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </Select>
            </Field>
            <Field label="Age" error={err(e, 'estimatedAge')}>
              <Select className={big} {...form.register('estimatedAge')}>
                <option value="">Not sure</option>
                {[
                  'Below 6 months',
                  '6–12 months',
                  '1 year',
                  '2 years',
                  '3 years',
                  '4 years',
                  '5 years or older',
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Color and Markings" error={err(e, 'markings')}>
            <Textarea
              rows={2}
              {...form.register('markings')}
              placeholder="e.g. black with a white forehead"
            />
          </Field>
          <Field label="Photo of the Animal With Its Tag" hint="Helps the office check it quickly.">
            <PhotoPicker files={photos} onFilesChange={setPhotos} max={3} />
          </Field>
          <Button type="submit" loading={busy} className={cn(big, 'w-full')}>
            <Tag /> Send to the Office
          </Button>
        </form>
      </Panel>
      <CameraScanner
        open={camera}
        onOpenChange={setCamera}
        title="Scan the Tag"
        onCode={(t) => form.setValue('tagCode', scanCode(t), { shouldValidate: true, shouldDirty: true })}
      />
    </Screen>
  );
}

/** /app/scan?q=… — a QR link opened with the phone camera lands here. */
export function OwnerScanScreen() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const { message, handle } = useScanAnswer();
  const [checked, setChecked] = useState(!q);
  useEffect(() => {
    if (!q) return;
    api
      .get<ScanAnswer>(`/api/my/scan?q=${encodeURIComponent(q)}`)
      .then((a) => handle(a))
      .catch(() => undefined)
      .finally(() => setChecked(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  if (!checked) return <Loading />;
  return (
    <Screen title="Scan a Tag" back="/app/livestock">
      {message && <Panel tone="amber">{message}</Panel>}
      <Panel>
        <OwnerScanBox onAnswer={(a) => handle(a)} />
      </Panel>
    </Screen>
  );
}
