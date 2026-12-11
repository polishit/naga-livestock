import { CheckCircle2, CircleOff, PawPrint, Phone, Plus, ScanLine, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import {
  BARANGAYS,
  MIN_DATE,
  MISSING_STATUS_LABELS,
  SPECIES,
  fmtDate,
  fmtDateTime,
  isoDate,
  missingReportSchema,
  type MissingStatus,
} from '@livestock/shared';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useLookups, useResetOnOpen, useSave } from '@/lib/hooks';
import { DataTable } from '@/components/DataTable';
import { ScanBox, type ScanResult } from '@/components/ScanTag';
import { err, useZodForm } from '@/components/forms';
import { ErrorBox, FilterNote, PageHeader, StatCard } from '@/components/page';
import { Badge, Button, Card, Dialog, Field, Input, Select, Textarea, type Tone } from '@/components/ui';

export interface MissingRow {
  id: number;
  code: string;
  status: MissingStatus;
  statusLabel: string;
  species: string;
  heads: number;
  description: string | null;
  lastSeenAt: string;
  lastSeenPlace: string;
  barangay: string;
  foundAt: string | null;
  foundNote: string | null;
  strayId: number | null;
  reportedVia: string;
  createdAt: string;
  owner: { id: number; fullName: string; contact: string | null } | null;
  farm: { id: number; name: string } | null;
  animal: { id: number; code: string; earTag: string | null; chip: string | null } | null;
}
interface StrayRow {
  id: number;
  code: string;
  discoveredAt: string;
  species: string;
  earTag: string | null;
  barangay: string;
  location: string;
  ownerName?: string | null;
  status: string;
}
const TONE: Record<MissingStatus, Tone> = { MISSING: 'red', FOUND: 'green', CLOSED: 'slate' };

/**
 * Missing & Found Livestock (Reports, Assistance & Monitoring): animals owners reported missing, and
 * animals found by the office. A found animal with a chip or ear tag is matched to its owner by scanning.
 */
export function MissingPage() {
  const { canEdit } = useAuth();
  const [tab, setTab] = useState<'MISSING' | 'FOUND' | 'CLOSED' | 'strays'>('MISSING');
  const [dlg, setDlg] = useState<null | 'found' | 'report'>(null);
  const [open, setOpen] = useState<MissingRow | null>(null);
  const all = useApi<MissingRow[]>('/api/missing');
  const strayQ = useApi<StrayRow[]>('/api/strays');
  // A found animal that matched a missing report is counted once, as "Returned to Owner";
  // "Found, Owner Unknown" keeps only the found animals not matched to a report.
  const matched = new Set((all.data ?? []).map((r) => r.strayId).filter((x): x is number => !!x));
  const strays = { ...strayQ, data: strayQ.data?.filter((x) => !matched.has(x.id)) };
  const rows = (all.data ?? []).filter((r) => r.status === tab);
  const count = (s: MissingStatus) => all.data?.filter((r) => r.status === s).length ?? 0;
  return (
    <div>
      <PageHeader
        title="Missing & Found Livestock"
        subtitle="Animals owners reported missing, and animals the office found. Scan a found animal’s chip or tag to find its owner."
        actions={
          canEdit && (
            <>
              <Button variant="outline" onClick={() => setDlg('report')}>
                <Plus /> Report Missing Animal
              </Button>
              <Button onClick={() => setDlg('found')}>
                <ScanLine /> Record Found Animal
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Still Missing"
          value={count('MISSING')}
          sub="Reported missing, not yet found"
          icon={Search}
          tone="red"
          onClick={() => setTab('MISSING')}
          active={tab === 'MISSING'}
        />
        <StatCard
          label="Returned to Owner"
          value={count('FOUND')}
          sub="Missing animals that were found"
          icon={CheckCircle2}
          onClick={() => setTab('FOUND')}
          active={tab === 'FOUND'}
        />
        <StatCard
          label="Found, Owner Unknown"
          value={strays.data?.length ?? '—'}
          sub="Stray animals the office picked up"
          icon={PawPrint}
          tone="blue"
          onClick={() => setTab('strays')}
          active={tab === 'strays'}
        />
        <StatCard
          label="Closed"
          value={count('CLOSED')}
          sub="No longer searched for"
          icon={CircleOff}
          tone="orange"
          onClick={() => setTab('CLOSED')}
          active={tab === 'CLOSED'}
        />
      </div>
      {all.error ? (
        <ErrorBox error={all.error} />
      ) : (
        <Card>
          <FilterNote
            label={
              {
                MISSING: 'Still missing',
                FOUND: 'Returned to owner',
                CLOSED: 'Closed',
                strays: 'Found, owner unknown',
              }[tab]
            }
          />
          {tab === 'strays' ? (
            <DataTable
              rows={strays.data}
              loading={strays.isLoading}
              rowKey={(r) => r.id}
              mobileTitle="species"
              searchText={(r) => `${r.code} ${r.species} ${r.earTag ?? ''} ${r.barangay} ${r.location}`}
              empty="No found animals recorded."
              columns={[
                { key: 'code', header: 'Record' },
                { key: 'discoveredAt', header: 'Found', cell: (r) => fmtDateTime(r.discoveredAt) },
                { key: 'species', header: 'Animal' },
                { key: 'earTag', header: 'Tag / chip', cell: (r) => r.earTag ?? '—' },
                { key: 'location', header: 'Where', cell: (r) => `${r.location}, ${r.barangay}` },
                { key: 'ownerName', header: 'Owner', cell: (r) => r.ownerName ?? 'Unknown' },
              ]}
            />
          ) : (
            <DataTable
              rows={rows}
              loading={all.isLoading}
              rowKey={(r) => r.id}
              onRowClick={setOpen}
              mobileTitle="species"
              searchText={(r) =>
                `${r.code} ${r.species} ${r.owner?.fullName ?? ''} ${r.barangay} ${r.animal?.chip ?? ''} ${r.animal?.earTag ?? ''}`
              }
              empty={tab === 'MISSING' ? 'No animal is missing.' : 'None.'}
              columns={[
                { key: 'code', header: 'Report' },
                {
                  key: 'species',
                  header: 'Animal',
                  cell: (r) => `${r.heads} ${r.species}${r.animal ? ` · ${r.animal.code}` : ''}`,
                },
                { key: 'owner', header: 'Owner', cell: (r) => r.owner?.fullName ?? '—' },
                {
                  key: 'lastSeenAt',
                  header: 'Last seen',
                  cell: (r) => `${fmtDate(r.lastSeenAt)} · ${r.lastSeenPlace}`,
                },
                { key: 'barangay', header: 'Barangay' },
                {
                  key: 'status',
                  header: 'Status',
                  cell: (r) => <Badge tone={TONE[r.status]}>{r.statusLabel}</Badge>,
                },
              ]}
            />
          )}
        </Card>
      )}
      <FoundAnimalDialog open={dlg === 'found'} onOpenChange={(o) => setDlg(o ? 'found' : null)} />
      <ReportMissingDialog open={dlg === 'report'} onOpenChange={(o) => setDlg(o ? 'report' : null)} />
      <MissingDetailDialog row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function MissingDetailDialog({ row, onClose }: { row: MissingRow | null; onClose: () => void }) {
  const { canEdit } = useAuth();
  const qc = useQueryClient();
  const [mode, setMode] = useState<null | 'FOUND' | 'CLOSED'>(null);
  const [date, setDate] = useState(isoDate());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setMode(null);
    setNote('');
    setDate(isoDate());
  }, [row]);
  const settle = async () => {
    if (!row || !mode) return;
    if (mode === 'CLOSED' && !note.trim()) {
      toast.error('Give the reason for closing.');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/api/missing/${row.id}/status`, { status: mode, date, note });
      toast.success(
        mode === 'FOUND' ? 'Marked found. The owner was told.' : 'Report closed. The owner was told.',
      );
      await qc.invalidateQueries();
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!row}
      onOpenChange={(o) => !o && onClose()}
      title={row ? `${row.code}: ${row.heads} ${row.species}` : ''}
      size="sm"
    >
      {row && (
        <div className="space-y-3 text-[14.5px]">
          <Badge tone={TONE[row.status]}>{MISSING_STATUS_LABELS[row.status]}</Badge>
          <p>
            <b>{row.owner?.fullName}</b>
            {row.owner?.contact && (
              <a className="link ml-2 inline-flex items-center gap-1" href={`tel:${row.owner.contact}`}>
                <Phone className="h-3.5 w-3.5" /> {row.owner.contact}
              </a>
            )}
            <br />
            {row.farm?.name} · {row.barangay}
          </p>
          <p>
            Last seen {fmtDate(row.lastSeenAt)} at {row.lastSeenPlace}
            {row.description ? <span className="block text-slate-600">{row.description}</span> : null}
          </p>
          {row.animal && (
            <p>
              <Link className="link" to={`/animals/${row.animal.id}`} onClick={onClose}>
                {row.animal.code}
              </Link>
              {row.animal.earTag ? ` · ear tag ${row.animal.earTag}` : ''}
              {row.animal.chip ? <span className="font-mono"> · chip {row.animal.chip}</span> : ''}
            </p>
          )}
          {row.foundAt && (
            <p className="text-slate-600">
              {row.status === 'FOUND' ? 'Found' : 'Closed'} {fmtDate(row.foundAt)}
              {row.foundNote ? ` · ${row.foundNote}` : ''}
            </p>
          )}
          <p className="text-[12.5px] text-slate-500">
            Reported {row.reportedVia === 'OWNER_APP' ? 'in the owner app' : 'at the office'} ·{' '}
            {fmtDateTime(row.createdAt)}
          </p>
          {canEdit && row.status === 'MISSING' && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              {!mode ? (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setMode('FOUND')}>
                    Mark Found
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setMode('CLOSED')}>
                    Close (Not Found)
                  </Button>
                </div>
              ) : (
                <>
                  <Field label={mode === 'FOUND' ? 'Date Found *' : 'Date *'}>
                    <Input
                      type="date"
                      min={row.lastSeenAt}
                      max={isoDate()}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </Field>
                  <Field label={mode === 'FOUND' ? 'Where and how it was found' : 'Reason *'}>
                    <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                  <div className="flex gap-2">
                    <Button size="sm" loading={busy} onClick={() => void settle()}>
                      Save and Tell the Owner
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setMode(null)}>
                      Back
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** A found animal: scan its chip or tag; a missing one is matched to its owner by itself. */
function FoundAnimalDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [scan, setScan] = useState<{ r: ScanResult; typed: string } | null>(null);
  const [species, setSpecies] = useState('');
  const [barangay, setBarangay] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<MissingRow[] | null>(null);
  const [strayId, setStrayId] = useState<number | null>(null);
  useEffect(() => {
    if (open) {
      setScan(null);
      setSpecies('');
      setBarangay('');
      setLocation('');
      setDescription('');
      setMatches(null);
      setStrayId(null);
    }
  }, [open]);
  const save = async () => {
    if (!species || !barangay || !location.trim()) {
      toast.error('Fill in the animal, barangay and where it was found.');
      return;
    }
    setBusy(true);
    try {
      const st = await api.post<{ id: number; code: string; matchedMissing: string | null }>('/api/strays', {
        earTag: scan?.r.found === 'animal' ? scan.typed : undefined,
        species,
        barangay,
        location,
        description,
      });
      await qc.invalidateQueries();
      if (st.matchedMissing) {
        toast.success(
          `${st.code} saved. It is the animal reported missing in ${st.matchedMissing}; the owner was told.`,
        );
        onOpenChange(false);
        return;
      }
      toast.success(`${st.code} saved.`);
      setStrayId(st.id);
      // No tag match: show missing reports it may belong to.
      const m = await api.get<{ rows: MissingRow[] }>(
        `/api/missing/matches?species=${encodeURIComponent(species)}&barangay=${encodeURIComponent(barangay)}`,
      );
      setMatches(m.rows);
      if (!m.rows.length) onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  const match = async (m: MissingRow) => {
    try {
      await api.post(`/api/missing/${m.id}/status`, {
        status: 'FOUND',
        date: isoDate(),
        note: `Found at ${location}, ${barangay}.`,
        strayId,
      });
      toast.success(`Matched with ${m.code}. ${m.owner?.fullName ?? 'The owner'} was told.`);
      await qc.invalidateQueries();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save.');
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record Found Animal"
      size="md"
      guardChanges={false}
    >
      {matches ? (
        <div className="space-y-3">
          <p className="text-[14.5px]">
            It may be one of these missing animals. Check with the owner, then match it:
          </p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {matches.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[14px]"
              >
                <span>
                  <b>{m.code}</b> · {m.heads} {m.species} · {m.owner?.fullName} · last seen{' '}
                  {fmtDate(m.lastSeenAt)} at {m.lastSeenPlace} ({m.barangay})
                </span>
                <Button size="xs" onClick={() => void match(m)}>
                  This Is It
                </Button>
              </li>
            ))}
          </ul>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            None of These
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <ScanBox
            purpose="FOUND"
            onResult={(r, typed) => {
              setScan({ r, typed });
              if (r.animal) {
                setSpecies(r.animal.species);
                setBarangay((b) => b || r.animal!.barangay);
              }
            }}
          />
          {scan?.r.found === 'animal' && scan.r.animal && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[14px]">
              <b>
                {scan.r.animal.code} · {scan.r.animal.species}
              </b>{' '}
              — owner <b>{scan.r.animal.ownerName}</b>
              {scan.r.animal.ownerContact ? ` · ${scan.r.animal.ownerContact}` : ''} ({scan.r.animal.farmName}
              )
              {scan.r.animal.status === 'MISSING' && (
                <span className="mt-1 block font-semibold text-emerald-900">
                  This animal was reported missing. Saving tells the owner it was found.
                </span>
              )}
            </div>
          )}
          {scan && scan.r.found !== 'animal' && (
            <p className="text-[14px] text-slate-600">
              No owner found for this tag. Fill in what you see; matching missing reports are shown after
              saving.
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Animal *">
              <Select value={species} onChange={(e) => setSpecies(e.target.value)} aria-label="Animal">
                <option value="">Select…</option>
                {SPECIES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label="Barangay Where Found *">
              <Select
                value={barangay}
                onChange={(e) => setBarangay(e.target.value)}
                aria-label="Barangay where found"
              >
                <option value="">Select…</option>
                {BARANGAYS.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </Select>
            </Field>
            <Field label="Where Exactly *" className="sm:col-span-2">
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                aria-label="Where exactly"
                placeholder="e.g. near the chapel"
              />
            </Field>
            <Field label="Description" className="sm:col-span-2">
              <Textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                aria-label="Description"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void save()}>
              Save Found Animal
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** The office records a missing animal an owner reported by phone or at the office. */
function ReportMissingDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data: lookups } = useLookups();
  const form = useZodForm(missingReportSchema, {});
  useResetOnOpen(open, form, {
    ownerId: '',
    farmId: '',
    animalId: '',
    species: '',
    heads: '1',
    lastSeenAt: isoDate(),
    lastSeenPlace: '',
    description: '',
  } as any);
  const save = useSave<any>('POST', '/api/missing', {
    success: 'Missing animal recorded.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const ownerId = Number(form.watch('ownerId')) || 0;
  const farmId = Number(form.watch('farmId')) || 0;
  const farms = (lookups?.farms ?? []).filter((f) => f.ownerId === ownerId);
  const animals = (lookups?.animals ?? []).filter((a) => a.farmId === farmId);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Report Missing Animal"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="missing-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="missing-form"
        noValidate
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label="Owner *" error={err(e, 'ownerId')}>
          <Select {...form.register('ownerId')}>
            <option value="">Select…</option>
            {(lookups?.owners ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.fullName} · {o.barangay}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Farm *" error={err(e, 'farmId')}>
          <Select {...form.register('farmId')} disabled={!ownerId}>
            <option value="">{ownerId ? 'Select…' : 'Select the owner first'}</option>
            {farms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tagged Animal" error={err(e, 'animalId')} hint="If it has its own ear tag or chip.">
          <Select
            {...form.register('animalId', {
              onChange: (ev) => {
                const a = animals.find((x) => String(x.id) === ev.target.value);
                if (a) form.setValue('species', a.species, { shouldValidate: true });
              },
            })}
            disabled={!farmId}
          >
            <option value="">None (not tagged)</option>
            {animals.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.species}
                {a.earTag ? ` · ${a.earTag}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Animal *" error={err(e, 'species')}>
          <Select {...form.register('species')}>
            <option value="">Select…</option>
            {SPECIES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="How Many *" error={err(e, 'heads')}>
          <Input type="number" min={1} {...form.register('heads')} disabled={!!form.watch('animalId')} />
        </Field>
        <Field label="Last Seen *" error={err(e, 'lastSeenAt')}>
          <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('lastSeenAt')} />
        </Field>
        <Field label="Where It Was Last Seen *" error={err(e, 'lastSeenPlace')} className="sm:col-span-2">
          <Input {...form.register('lastSeenPlace')} />
        </Field>
        <Field label="Description" error={err(e, 'description')} className="sm:col-span-2">
          <Textarea rows={2} {...form.register('description')} placeholder="Color, markings, size…" />
        </Field>
      </form>
    </Dialog>
  );
}
