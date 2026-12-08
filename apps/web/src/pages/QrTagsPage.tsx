import { Ban, CircleCheck, Printer, QrCode, Smartphone, Tag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { fmtDate, qrTagGenerateSchema } from '@livestock/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useResetOnOpen, useSave } from '@/lib/hooks';
import { qs } from '@/lib/utils';
import { DataTable } from '@/components/DataTable';
import { PhotoGallery, err, useZodForm } from '@/components/forms';
import { ErrorBox, PageHeader, StatCard } from '@/components/page';
import { Badge, Button, Card, Dialog, Field, Input, Select, Textarea, type Tone } from '@/components/ui';
import { openPrint } from '@/components/Qr';
import { ScanModeCard } from './ChecksPage';
import { ScanAnswer, ScanBox, scanLookup, type ScanResult } from '@/components/ScanTag';

interface TagRow {
  id: number;
  code: string;
  status: 'AVAILABLE' | 'USED' | 'VOID';
  statusLabel: string;
  batch: string | null;
  animalId: number | null;
  animalCode: string | null;
  species: string | null;
  usedAt: string | null;
  voidReason: string | null;
  createdAt: string;
}
interface TagSummary {
  available: number;
  used: number;
  void: number;
  total: number;
  batches: { batch: string; count: number; at: string }[];
  pendingClaims: number;
}
const TONE: Record<TagRow['status'], Tone> = { AVAILABLE: 'green', USED: 'blue', VOID: 'slate' };
const SHORT: Record<TagRow['status'], string> = { AVAILABLE: 'Blank', USED: 'On an animal', VOID: 'Voided' };

/**
 * QR Tag Stock (Logistics): blank QR ear tags printed by the office. A blank tag is put on an animal
 * and scanned when the animal is registered; owners can also register an animal with one in the app.
 */
export function QrTagsPage() {
  const { canEdit } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [printing, setPrinting] = useState(false);
  const [voiding, setVoiding] = useState<TagRow | null>(null);
  const summary = useApi<TagSummary>('/api/tags/summary').data;
  const { data, isLoading, error } = useApi<TagRow[]>(`/api/tags${qs({ status: status || undefined })}`);
  const setStatus = (v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set('status', v);
    else p.delete('status');
    setParams(p, { replace: true });
  };
  return (
    <div>
      <PageHeader
        title="QR Tag Stock"
        subtitle="Blank QR ear tags printed by the office, and the tags already on animals."
        actions={
          canEdit && (
            <Button onClick={() => setPrinting(true)}>
              <Printer /> Print New Tags
            </Button>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Blank Tags"
          value={summary?.available ?? '—'}
          sub="Ready to put on an animal"
          icon={QrCode}
          onClick={() => setStatus('AVAILABLE')}
          active={status === 'AVAILABLE'}
        />
        <StatCard
          label="On Animals"
          value={summary?.used ?? '—'}
          icon={CircleCheck}
          tone="blue"
          onClick={() => setStatus('USED')}
          active={status === 'USED'}
        />
        <StatCard
          label="Voided"
          value={summary?.void ?? '—'}
          sub="Lost, damaged or replaced"
          icon={Ban}
          tone="red"
          onClick={() => setStatus('VOID')}
          active={status === 'VOID'}
        />
        <StatCard
          label="Registered by Owners"
          value={summary?.pendingClaims ?? '—'}
          sub="Waiting for the office to check"
          icon={Smartphone}
          tone="orange"
          to="/animals"
        />
      </div>
      {!!summary?.batches.length && (
        <Card className="mb-4 p-3">
          <p className="mb-2 text-[14px] font-semibold">Printed Sheets</p>
          <div className="flex flex-wrap gap-2">
            {summary.batches.map((b) => (
              <Button key={b.batch} size="sm" variant="outline" onClick={() => openPrint({ batch: b.batch })}>
                <Printer /> {b.batch} · {b.count} tags
              </Button>
            ))}
          </div>
        </Card>
      )}
      {error ? (
        <ErrorBox error={error} />
      ) : (
        <Card>
          <DataTable
            rows={data}
            loading={isLoading}
            rowKey={(r) => r.id}
            initialSearch={params.get('q') ?? ''}
            empty="No QR tags yet. Select “Print New Tags” to make a sheet of blank tags."
            searchText={(r) => `${r.code} ${r.batch ?? ''} ${r.animalCode ?? ''} ${r.species ?? ''}`}
            columns={[
              {
                key: 'code',
                header: 'Tag',
                cell: (r) => <span className="font-mono font-semibold">{r.code}</span>,
              },
              {
                key: 'status',
                header: 'Status',
                cell: (r) => <Badge tone={TONE[r.status]}>{SHORT[r.status]}</Badge>,
              },
              {
                key: 'animalCode',
                header: 'Animal',
                cell: (r) =>
                  r.animalId ? (
                    <Link className="text-brand-strong underline" to={`/animals/${r.animalId}`}>
                      {r.animalCode} · {r.species}
                    </Link>
                  ) : r.voidReason ? (
                    <span className="text-slate-500">{r.voidReason}</span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  ),
              },
              { key: 'batch', header: 'Sheet' },
              { key: 'createdAt', header: 'Printed', cell: (r) => fmtDate(r.createdAt) },
              {
                key: 'actions',
                header: '',
                cell: (r) => (
                  <div className="flex justify-end gap-1">
                    {r.status !== 'VOID' && (
                      <Button size="sm" variant="ghost" onClick={() => openPrint({ tagIds: r.id })}>
                        <Printer /> Reprint
                      </Button>
                    )}
                    {canEdit && r.status !== 'VOID' && (
                      <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}>
                        <Ban /> Void
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </Card>
      )}
      <PrintTagsDialog open={printing} onOpenChange={setPrinting} />
      <VoidTagDialog tag={voiding} onClose={() => setVoiding(null)} />
    </div>
  );
}

function PrintTagsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const form = useZodForm(qrTagGenerateSchema, {});
  useResetOnOpen(open, form, { count: '30', batch: '' } as any);
  const save = useSave<any, { ids: number[]; first: string; last: string }>('POST', '/api/tags/generate', {
    success: 'Blank tags made. The print page opened in a new tab.',
    form,
    onDone: (res) => {
      onOpenChange(false);
      if ('ids' in res) openPrint({ tagIds: res.ids });
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Print New Blank Tags"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="qr-print-form" type="submit" loading={save.isPending}>
            <Printer /> Make and Print
          </Button>
        </>
      }
    >
      <form
        id="qr-print-form"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="space-y-4"
      >
        <p className="text-[14px] text-slate-600">
          New tags are numbered after the last tag made (QT-000001, QT-000002…). 12 tags fit on one A4 sheet.
        </p>
        <Field label="How Many Tags *" error={err(e, 'count')}>
          <Input type="number" min={1} max={500} inputMode="numeric" {...form.register('count')} />
        </Field>
        <Field
          label="Sheet Name (Optional)"
          error={err(e, 'batch')}
          hint="e.g. the barangay or the drive they are for"
        >
          <Input {...form.register('batch')} placeholder="e.g. Pacol drive, December" />
        </Field>
      </form>
    </Dialog>
  );
}

function VoidTagDialog({ tag, onClose }: { tag: TagRow | null; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const qc = useQueryClient();
  useEffect(() => {
    setReason('');
    setProblem(null);
  }, [tag]);
  const submit = async () => {
    if (!tag) return;
    if (!reason.trim()) return setProblem('Enter the reason');
    setBusy(true);
    try {
      await api.post(`/api/tags/${tag.id}/void`, { reason: reason.trim() });
      toast.success(`${tag.code} voided.`);
      void qc.invalidateQueries();
      onClose();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not void the tag. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!tag}
      onOpenChange={(o) => !o && onClose()}
      title={`Void ${tag?.code ?? ''}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void submit()} loading={busy}>
            Void Tag
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[14px] text-slate-600">
          {tag?.animalId
            ? `The tag comes off ${tag.animalCode}. The animal keeps its Animal ID; reprint its tag from the animal's page.`
            : 'A voided tag can no longer be used to register an animal.'}
        </p>
        <Field label="Reason *" error={problem ?? undefined}>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select…</option>
            <option>Lost before use</option>
            <option>Damaged or unreadable</option>
            <option>Fell off the animal</option>
            <option>Printed by mistake</option>
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

/** Scan page: opened by a QR link (/s/…) or the Scan Tag button, with what was found. */
export function ScanPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [result, setResult] = useState<ScanResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!q) return;
    setProblem(null);
    scanLookup(q)
      .then(setResult)
      .catch((e) => setProblem(e instanceof ApiError ? e.message : 'Could not look it up. Try again.'));
  }, [q]);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title="Scan Tag"
        subtitle="Scan a QR tag, an RFID chip or an owner card, or type the number."
      />
      <div className="mb-4">
        <ScanModeCard />
      </div>
      <Card className="space-y-4 p-4">
        <ScanBox onResult={(r) => setResult(r)} autoFocus={!q} />
        {problem && <p className="text-[14px] text-red-600">{problem}</p>}
        {result && <ScanAnswer r={result} />}
      </Card>
    </div>
  );
}

/* ---------------- animals registered by owners in the app ---------------- */

interface Claim {
  id: number;
  code: string;
  tagCode: string;
  species: string;
  sex: string;
  breed: string | null;
  estimatedAge: string | null;
  markings: string | null;
  photoKeys: string[];
  ownerId: number;
  ownerName: string;
  ownerContact: string | null;
  farmId: number;
  farmName: string;
  barangay: string;
  createdAt: string;
  groups: { id: number; code: string; count: number; tagged: number; breed: string | null }[];
}

/** Top of Individual Livestock: animals owners registered by scanning a blank tag in the app. */
export function PendingClaims() {
  const { data } = useApi<Claim[]>('/api/tags/claims');
  const [params, setParams] = useSearchParams();
  const openId = Number(params.get('claim')) || null;
  const open = data?.find((c) => c.id === openId) ?? null;
  const setOpen = (id: number | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('claim', String(id));
    else p.delete('claim');
    setParams(p, { replace: true });
  };
  if (!data?.length) return null;
  return (
    <Card className="mb-4 border-amber-300 bg-amber-50/60 p-3">
      <p className="flex items-center gap-1.5 text-[15px] font-semibold text-slate-900">
        <Smartphone className="h-4 w-4 text-amber-700" /> Registered by Owners in the App ({data.length})
      </p>
      <p className="mb-2 text-[13px] text-slate-600">
        The owner scanned a blank QR tag and sent the animal. Check it, then register it.
      </p>
      <ul className="divide-y divide-amber-200">
        {data.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold">
                {c.species} ({c.sex}) · <span className="font-mono">{c.tagCode}</span>
              </p>
              <p className="text-[13px] text-slate-600">
                {c.ownerName} · {c.farmName}, {c.barangay} · sent {fmtDate(c.createdAt)}
              </p>
            </div>
            <Button size="sm" onClick={() => setOpen(c.id)}>
              Check
            </Button>
          </li>
        ))}
      </ul>
      <ClaimDialog claim={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

function ClaimDialog({ claim, onClose }: { claim: Claim | null; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [groupId, setGroupId] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setGroupId('');
    setRejecting(false);
    setReason('');
    setProblem(null);
  }, [claim]);
  if (!claim) return null;
  const withRoom = claim.groups.find((g) => g.tagged < g.count);
  const picked = claim.groups.find((g) => String(g.id) === groupId) ?? withRoom ?? claim.groups[0];
  const countNote = !picked
    ? `No ${claim.species.toLowerCase()} herd on this farm yet: one is made with 1 head.`
    : picked.tagged >= picked.count
      ? `${picked.code} has ${picked.count} head, all tagged: the count goes up to ${picked.count + 1}.`
      : `Counted in ${picked.code} (${picked.count - picked.tagged} untagged head left; the count stays ${picked.count}).`;
  const approve = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await api.post<{ animalId: number; animalCode: string }>(
        `/api/tags/claims/${claim.id}/approve`,
        {
          groupId: groupId || undefined,
        },
      );
      toast.success(`Registered as ${r.animalCode}. The owner was told.`);
      void qc.invalidateQueries();
      onClose();
      navigate(`/animals/${r.animalId}`);
    } catch (e) {
      setProblem(
        e instanceof ApiError ? (e.fieldErrors?.groupId?.[0] ?? e.message) : 'Could not register. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };
  const reject = async () => {
    if (!reason.trim()) return setProblem('Tell the owner why');
    setBusy(true);
    setProblem(null);
    try {
      await api.post(`/api/tags/claims/${claim.id}/reject`, { reason: reason.trim() });
      toast.success('The owner was told it was not approved.');
      void qc.invalidateQueries();
      onClose();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Check ${claim.code}`}
      size="md"
      guardChanges={false}
      footer={
        rejecting ? (
          <>
            <Button variant="outline" onClick={() => setRejecting(false)}>
              Back
            </Button>
            <Button variant="destructive" onClick={() => void reject()} loading={busy}>
              Send to the Owner
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => setRejecting(true)}>
              Not Approved
            </Button>
            <Button onClick={() => void approve()} loading={busy}>
              <Tag /> Register Animal
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
          <dt className="text-slate-500">Tag</dt>
          <dd className="font-mono font-semibold">{claim.tagCode}</dd>
          <dt className="text-slate-500">Animal</dt>
          <dd>
            {claim.species} · {claim.sex}
            {claim.breed ? ` · ${claim.breed}` : ''}
          </dd>
          <dt className="text-slate-500">Age</dt>
          <dd>{claim.estimatedAge ?? '—'}</dd>
          <dt className="text-slate-500">Markings</dt>
          <dd>{claim.markings ?? '—'}</dd>
          <dt className="text-slate-500">Owner</dt>
          <dd>
            <Link className="text-brand-strong underline" to={`/owners/${claim.ownerId}`}>
              {claim.ownerName}
            </Link>
            {claim.ownerContact ? ` · ${claim.ownerContact}` : ''}
          </dd>
          <dt className="text-slate-500">Farm</dt>
          <dd>
            <Link className="text-brand-strong underline" to={`/farms/${claim.farmId}`}>
              {claim.farmName}
            </Link>
            , {claim.barangay}
          </dd>
        </dl>
        {claim.photoKeys.length > 0 ? (
          <PhotoGallery keys={claim.photoKeys} />
        ) : (
          <p className="text-[13px] text-slate-500">No photo sent.</p>
        )}
        {rejecting ? (
          <Field label="Reason (sent to the owner) *" error={problem ?? undefined}>
            <Textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. The photo does not show the tag. Please send it again with a clear photo."
            />
          </Field>
        ) : (
          <>
            <Field label="Herd" hint={countNote}>
              <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">Pick automatically</option>
                {claim.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code} · {g.tagged} of {g.count} tagged{g.breed ? ` · ${g.breed}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
            {problem && <p className="text-[14px] text-red-600">{problem}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
