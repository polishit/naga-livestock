import { AlertTriangle, CheckCircle2, ClipboardCheck, MapPin, Play, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtDate, fmtDateTime } from '@livestock/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useSave } from '@/lib/hooks';
import { getScanMode, scanParams, setScanMode, type ScanMode } from '@/lib/scanContext';
import { DataTable } from '@/components/DataTable';
import { ErrorBox, Loading, PageHeader } from '@/components/page';
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { ScanAlerts, ScanBox, type ScanResult } from '@/components/ScanTag';
import { LivestockTabs } from '@/components/PageTabs';

interface AuditRow {
  id: number;
  code: string;
  status: 'OPEN' | 'DONE';
  farmId: number;
  farmName: string;
  farmCode: string;
  barangay: string;
  ownerName: string;
  expectedCount: number;
  foundCount: number;
  othersCount: number;
  notFoundCount: number;
  note: string | null;
  startedBy: string | null;
  createdAt: string;
  finishedAt: string | null;
}
interface AuditAnimal {
  id: number;
  code: string;
  earTag: string | null;
  species: string;
  sex: string;
  status: string;
  farmName: string;
  lastSeenAt: string | null;
  found?: boolean;
}
interface AuditFull extends AuditRow {
  animals: AuditAnimal[];
  others: AuditAnimal[];
}
interface ScanLogRow {
  id: number;
  at: string;
  code: string;
  found: string;
  purposeLabel: string;
  place: string | null;
  lat: number | null;
  lng: number | null;
  alert: string | null;
  by: string | null;
  animalId: number | null;
  animalCode: string | null;
  species: string | null;
}

/**
 * Livestock Checks (Reports, Assistance & Monitoring): tagged animals not seen for a long time,
 * field audits (scan every tag on a farm), and the log of every scan.
 */
/** The Scan Log, a tab of Individual Livestock: every scan, who, when and where. */
export function ScanLogPage() {
  return (
    <div>
      <PageHeader
        title="Individual Livestock"
        subtitle="Every scan of a chip, ear tag or record QR: who scanned it, when, where, and any warning."
      />
      <LivestockTabs />
      <ScanLogTab />
    </div>
  );
}

/**
 * Field audits of one farm (on the farm's page): start one and scan every tag there; animals not
 * scanned are listed at the end and can be reported missing. `ask` opens the start question
 * (from To Do: "animals not seen").
 */
export function FarmAudits({
  farmId,
  farmName,
  ask = false,
}: {
  farmId: number;
  farmName: string;
  ask?: boolean;
}) {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const q = useApi<AuditRow[]>('/api/monitoring/audits');
  const [confirming, setConfirming] = useState(ask);
  const rows = q.data?.filter((a) => a.farmId === farmId);
  const start = useSave<{ farmId: number }, { id: number; resumed: boolean }>(
    'POST',
    '/api/monitoring/audits',
    {
      success: 'Field audit started. Scan every tag.',
      onDone: (r) => {
        setConfirming(false);
        if (!('id' in r)) return;
        if (r.resumed) toast.info('This farm already has an audit in progress. It was opened.');
        navigate(`/checks/audits/${r.id}`);
      },
    },
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h2 className="text-[16px] font-semibold text-slate-900">Field Audits</h2>
          <p className="text-[13.5px] text-slate-600">
            Go to the farm and scan every chip or tag. Animals not scanned are listed so you can report them
            missing.
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setConfirming(true)}>
            <ClipboardCheck /> Start Field Audit
          </Button>
        )}
      </div>
      {rows && !rows.length ? (
        <p className="px-4 py-5 text-[14px] text-slate-500">No field audits on this farm yet.</p>
      ) : (
        <AuditsTab q={{ ...q, data: rows } as typeof q} bare />
      )}
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Start a Field Audit"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button loading={start.isPending} onClick={() => start.mutate({ farmId })} disabled={!canEdit}>
              <Play /> Start
            </Button>
          </>
        }
      >
        <p className="text-[14.5px] text-slate-700">
          Start a field audit at <b>{farmName}</b>? Go to the farm and scan the chip or tag of every animal.
          Animals not scanned are listed at the end, and you can report them missing.
        </p>
      </Dialog>
    </Card>
  );
}

function AuditsTab({ q, bare = false }: { q: ReturnType<typeof useApi<AuditRow[]>>; bare?: boolean }) {
  const navigate = useNavigate();
  if (q.error) return <ErrorBox error={q.error} />;
  const table = (
    <DataTable
      rows={q.data}
      loading={q.isLoading}
      rowKey={(r) => r.id}
      onRowClick={(r) => navigate(`/checks/audits/${r.id}`)}
      empty="No field audits yet. Select “Start Field Audit” and scan every tag on a farm."
      searchText={(r) => `${r.code} ${r.farmName} ${r.barangay} ${r.ownerName}`}
      columns={[
        { key: 'code', header: 'Audit', cell: (r) => <span className="font-medium">{r.code}</span> },
        { key: 'farmName', header: 'Farm', cell: (r) => `${r.farmName} (${r.barangay})` },
        {
          key: 'status',
          header: 'Status',
          cell: (r) =>
            r.status === 'OPEN' ? (
              <Badge tone="blue">In progress</Badge>
            ) : (
              <Badge tone="green">Finished</Badge>
            ),
        },
        {
          key: 'foundCount',
          header: 'Found',
          cell: (r) => (
            <span>
              {r.foundCount} of {r.expectedCount}
              {r.notFoundCount > 0 && r.status === 'DONE' && (
                <span className="ml-1 text-red-700">({r.notFoundCount} not found)</span>
              )}
            </span>
          ),
        },
        { key: 'startedBy', header: 'By' },
        { key: 'createdAt', header: 'Started', cell: (r) => fmtDate(r.createdAt) },
      ]}
    />
  );
  return bare ? table : <Card>{table}</Card>;
}

function ScanLogTab() {
  const [purpose, setPurpose] = useState('');
  const q = useApi<ScanLogRow[]>(`/api/monitoring/scans${purpose ? `?purpose=${purpose}` : ''}`);
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-3 py-3">
        <Field label="Purpose" className="w-56">
          <Select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            <option value="">All scans</option>
            <option value="CHECKPOINT">Checkpoint / slaughterhouse</option>
            <option value="AUDIT">Field audit</option>
            <option value="SERVICE">Service</option>
            <option value="FOUND">Found animal</option>
            <option value="LOOKUP">Looked up</option>
          </Select>
        </Field>
      </div>
      <DataTable
        rows={q.data}
        loading={q.isLoading}
        rowKey={(r) => r.id}
        empty="No scans yet."
        searchText={(r) => `${r.code} ${r.animalCode ?? ''} ${r.place ?? ''} ${r.by ?? ''} ${r.alert ?? ''}`}
        columns={[
          { key: 'at', header: 'When', cell: (r) => fmtDateTime(r.at) },
          {
            key: 'animalCode',
            header: 'Scanned',
            cell: (r) =>
              r.animalId ? (
                <Link className="text-brand-strong underline" to={`/animals/${r.animalId}`}>
                  {r.animalCode} · {r.species}
                </Link>
              ) : (
                <span className="font-mono text-[13px]">{r.code}</span>
              ),
          },
          { key: 'purposeLabel', header: 'Purpose' },
          {
            key: 'place',
            header: 'Where',
            cell: (r) => (
              <span>
                {r.place ?? ''}
                {r.lat != null && (
                  <a
                    className="ml-1 inline-flex items-center gap-0.5 text-brand-strong underline"
                    href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <MapPin className="h-3.5 w-3.5" /> map
                  </a>
                )}
                {!r.place && r.lat == null && <span className="text-slate-400">—</span>}
              </span>
            ),
          },
          { key: 'by', header: 'By' },
          {
            key: 'alert',
            header: 'Warning',
            cell: (r) =>
              r.alert ? <span className="text-[13px] font-medium text-red-700">{r.alert}</span> : null,
          },
        ]}
      />
    </Card>
  );
}

/** One field audit: scan every tag; the list shows which animals are found and which are not yet. */
export function AuditPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data, isLoading, error } = useApi<AuditFull>(`/api/monitoring/audits/${id}`);
  const [last, setLast] = useState<{ result: string; message: string; alerts: ScanResult['alerts'] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const open = data.status === 'OPEN';
  const scan = async (q: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await scanParams('AUDIT');
      const r = await api.post<{
        result: string;
        message: string;
        alerts: ScanResult['alerts'];
        audit: AuditFull;
      }>(`/api/monitoring/audits/${data.id}/scan`, {
        q,
        place: p.get('place') ?? undefined,
        lat: p.get('lat') ?? undefined,
        lng: p.get('lng') ?? undefined,
      });
      setLast(r);
      navigator.vibrate?.(r.result === 'FOUND' ? 60 : [60, 80, 60]);
      void qc.invalidateQueries();
    } catch (e) {
      setLast({
        result: 'ERROR',
        message: e instanceof ApiError ? e.message : 'Could not save the scan. Try again.',
        alerts: [],
      });
    } finally {
      setBusy(false);
    }
  };
  const pct = data.expectedCount ? Math.round((data.foundCount / data.expectedCount) * 100) : 0;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={`Field Audit ${data.code}`}
        subtitle={`${data.farmName} · ${data.barangay} · ${data.ownerName}`}
        actions={
          open && (
            <Button onClick={() => setFinishing(true)}>
              <CheckCircle2 /> Finish Audit
            </Button>
          )
        }
      />
      <Card className="mb-4 p-4">
        <div className="mb-2 flex items-center justify-between text-[15px]">
          <b>
            {data.foundCount} of {data.expectedCount} found
          </b>
          <span className="text-slate-500">
            {open ? 'In progress' : `Finished ${fmtDate(data.finishedAt!)}`}
          </span>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {open && (
          <div className="mt-4 space-y-2">
            <ScanBox
              purpose="AUDIT"
              busyLabel="Checking…"
              onResult={() => undefined}
              placeholder="Scan the next tag"
              intercept={(q) => void scan(q)}
            />
            {last && (
              <div className="space-y-2">
                <ScanAlerts alerts={last.alerts} />
                <p
                  className={
                    last.result === 'FOUND'
                      ? 'rounded-lg bg-emerald-50 px-3 py-2 text-[15px] font-semibold text-emerald-800'
                      : 'rounded-lg bg-amber-50 px-3 py-2 text-[15px] font-semibold text-amber-900'
                  }
                >
                  {last.message}
                </p>
              </div>
            )}
          </div>
        )}
        {!open && data.note && <p className="mt-3 text-[14px] text-slate-700">Note: {data.note}</p>}
      </Card>
      <Card>
        <ul className="divide-y divide-slate-100">
          {data.animals.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="min-w-0">
                <Link className="font-medium text-slate-900 underline" to={`/animals/${a.id}`}>
                  {a.code}
                </Link>{' '}
                <span className="text-[14px] text-slate-600">
                  · {a.species} ({a.sex}){a.earTag ? ` · ${a.earTag}` : ''}
                </span>
                {a.status === 'MISSING' && (
                  <Badge tone="red" className="ml-2">
                    Missing
                  </Badge>
                )}
              </span>
              {a.found ? (
                <Badge tone="green">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Found
                </Badge>
              ) : (
                <Badge tone={open ? 'slate' : 'red'}>{open ? 'Not yet' : 'Not found'}</Badge>
              )}
            </li>
          ))}
        </ul>
        {data.others.length > 0 && (
          <div className="border-t border-amber-200 bg-amber-50/60 px-4 py-3">
            <p className="mb-1 flex items-center gap-1.5 text-[14px] font-semibold text-amber-900">
              <ShieldAlert className="h-4 w-4" /> Scanned here but registered to another farm
            </p>
            {data.others.map((a) => (
              <p key={a.id} className="text-[14px]">
                <Link className="underline" to={`/animals/${a.id}`}>
                  {a.code}
                </Link>{' '}
                · {a.species} · {a.farmName} — record a transfer if it was sold to this farm.
              </p>
            ))}
          </div>
        )}
      </Card>
      <FinishDialog audit={finishing ? data : null} onClose={() => setFinishing(false)} />
    </div>
  );
}

function FinishDialog({ audit, onClose }: { audit: AuditFull | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setPicked([]);
    setNote('');
    setProblem(null);
  }, [audit]);
  if (!audit) return null;
  const missing = audit.animals.filter((a) => !a.found);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await api.post<{ reported: string[] }>(`/api/monitoring/audits/${audit.id}/finish`, {
        reportMissing: picked,
        note,
      });
      toast.success(
        r.reported.length ? `Audit finished. Reported missing: ${r.reported.join(', ')}.` : 'Audit finished.',
      );
      void qc.invalidateQueries();
      onClose();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not finish. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Finish ${audit.code}`}
      size="md"
      guardChanges={false}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Keep Scanning
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Finish Audit
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {missing.length === 0 ? (
          <p className="flex items-center gap-2 text-[15px] font-medium text-emerald-800">
            <CheckCircle2 className="h-5 w-5" /> Every tagged animal was found.
          </p>
        ) : (
          <>
            <p className="flex items-start gap-2 text-[14.5px] text-slate-800">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              {missing.length} animal{missing.length === 1 ? ' was' : 's were'} not scanned. Ask the owner
              first: it may have been sold, slaughtered or died. Tick the ones to report missing now.
            </p>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {missing.map((a) => (
                <Checkbox
                  key={a.id}
                  disabled={a.status !== 'ACTIVE'}
                  label={`${a.code} · ${a.species} (${a.sex})${a.status === 'MISSING' ? ' — already reported missing' : ''}`}
                  checked={picked.includes(a.id)}
                  onChange={(v) => setPicked((l) => (v ? [...l, a.id] : l.filter((x) => x !== a.id)))}
                />
              ))}
            </div>
          </>
        )}
        <Field label="Note">
          <Textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. 2 cows grazing far away; owner will bring them"
          />
        </Field>
        {problem && <p className="text-[14px] text-red-600">{problem}</p>}
      </div>
    </Dialog>
  );
}

/** Checkpoint mode for the scan page: every scan is logged as a checkpoint scan, with the place. */
export function ScanModeCard() {
  const [m, setM] = useState<ScanMode>(getScanMode);
  const [locProblem, setLocProblem] = useState<string | null>(null);
  const update = (x: Partial<ScanMode>) => {
    const next = { ...m, ...x };
    setM(next);
    setScanMode(next);
  };
  const askLocation = (on: boolean) => {
    setLocProblem(null);
    if (!on) return update({ useLocation: false });
    if (!navigator.geolocation) return setLocProblem('This device cannot share its location.');
    navigator.geolocation.getCurrentPosition(
      () => update({ useLocation: true }),
      () => setLocProblem('Location is blocked. Allow it for this site in the browser settings.'),
      { timeout: 8000 },
    );
  };
  return (
    <Card className={m.checkpoint ? 'border-red-300 bg-red-50/40 p-4' : 'p-4'}>
      <div className="space-y-3">
        <Checkbox
          label="Checkpoint / slaughterhouse mode (scans are logged as checkpoint scans)"
          checked={m.checkpoint}
          onChange={(v) => update({ checkpoint: v })}
        />
        {m.checkpoint && (
          <Field label="Place" hint="e.g. Naga City Abattoir, or the checkpoint name">
            <Input value={m.place} onChange={(e) => update({ place: e.target.value })} maxLength={120} />
          </Field>
        )}
        <Checkbox label="Save my location with each scan" checked={m.useLocation} onChange={askLocation} />
        {locProblem && <p className="text-[13.5px] text-red-600">{locProblem}</p>}
      </div>
    </Card>
  );
}
