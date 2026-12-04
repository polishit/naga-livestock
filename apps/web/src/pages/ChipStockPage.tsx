import { AlertTriangle, CircleCheck, Nfc, PackagePlus, Recycle, ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CHIP_KINDS,
  CHIP_KIND_LABELS,
  MIN_DATE,
  chipReceiveSchema,
  fmtDate,
  isoDate,
  normalizeChip,
} from '@livestock/shared';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useResetOnOpen, useSave } from '@/lib/hooks';
import { qs } from '@/lib/utils';
import { DataTable } from '@/components/DataTable';
import { err, useZodForm } from '@/components/forms';
import { ErrorBox, PageHeader, StatCard } from '@/components/page';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  Select,
  Tabs,
  Textarea,
  type Tone,
} from '@/components/ui';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

interface ChipRow {
  id: number;
  number: string;
  display: string;
  kind: string;
  kindLabel: string;
  status: 'AVAILABLE' | 'IN_USE' | 'DAMAGED' | 'LOST';
  statusLabel: string;
  uses: number;
  batch: string | null;
  receivedAt: string | null;
  remarks: string | null;
  animal: {
    id: number;
    code: string;
    species: string;
    status: string;
    farmId: number;
    farmName: string;
    ownerName: string;
    barangay: string;
  } | null;
}
interface ChipDetail extends ChipRow {
  history: {
    id: number;
    animalId: number;
    animalCode: string;
    species: string;
    attachedAt: string;
    removedAt: string | null;
    removeReasonLabel: string | null;
  }[];
}
interface ChipSummary {
  available: number;
  returned: number;
  inUse: number;
  damaged: number;
  lost: number;
  total: number;
  animals: number;
  chipped: number;
  percentChipped: number;
  toCollect: number;
}

const STATUS_TONE: Record<ChipRow['status'], Tone> = {
  AVAILABLE: 'green',
  IN_USE: 'blue',
  DAMAGED: 'red',
  LOST: 'slate',
};
type View = '' | 'AVAILABLE' | 'IN_USE' | 'COLLECT' | 'DAMAGED' | 'LOST';

/**
 * Chip Stock (Logistics): every RFID chip the office has, where it is now, and the chips to collect
 * from animals that died or were slaughtered so they can be reused.
 */
export function ChipStockPage() {
  const { canEdit } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = (params.get('status') ?? '') as View;
  const [receiving, setReceiving] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const summary = useApi<ChipSummary>('/api/chips/summary').data;
  const { data, isLoading, error } = useApi<ChipRow[]>(`/api/chips${qs({ status: view || undefined })}`);
  const q = params.get('q') ?? '';
  const setView = (v: View) => {
    const next = new URLSearchParams(params);
    if (v) next.set('status', v);
    else next.delete('status');
    setParams(next, { replace: true });
  };
  return (
    <div>
      <PageHeader
        title="RFID Chip Stock"
        subtitle="Every chip the office has: in stock, on an animal, or returned for reuse."
        actions={
          canEdit && (
            <Button onClick={() => setReceiving(true)}>
              <PackagePlus /> Receive Chips
            </Button>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Available"
          value={summary?.available ?? '—'}
          sub={summary ? `${summary.returned} returned and ready to reuse` : undefined}
          icon={CircleCheck}
          onClick={() => setView('AVAILABLE')}
          active={view === 'AVAILABLE'}
        />
        <StatCard
          label="On Animals"
          value={summary?.inUse ?? '—'}
          sub={summary ? `${summary.percentChipped}% of active animals chipped` : undefined}
          icon={Nfc}
          tone="blue"
          onClick={() => setView('IN_USE')}
          active={view === 'IN_USE'}
        />
        <StatCard
          label="To Collect"
          value={summary?.toCollect ?? '—'}
          sub="On animals that died or were slaughtered"
          icon={Recycle}
          tone="orange"
          onClick={() => setView('COLLECT')}
          active={view === 'COLLECT'}
        />
        <StatCard
          label="Damaged or Lost"
          value={summary ? summary.damaged + summary.lost : '—'}
          icon={AlertTriangle}
          tone="red"
          onClick={() => setView('DAMAGED')}
          active={view === 'DAMAGED' || view === 'LOST'}
        />
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : (
        <Card>
          <Tabs
            className="px-3 pt-2"
            value={view}
            onChange={setView}
            tabs={[
              { id: '', label: 'All' },
              { id: 'AVAILABLE', label: 'Available' },
              { id: 'IN_USE', label: 'On Animals' },
              { id: 'COLLECT', label: 'To Collect' },
              { id: 'DAMAGED', label: 'Damaged' },
              { id: 'LOST', label: 'Lost' },
            ]}
          />
          <DataTable
            rows={data}
            loading={isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpenId(r.id)}
            mobileTitle="display"
            initialSearch={q}
            searchText={(r) =>
              `${r.number} ${r.display} ${r.batch ?? ''} ${r.animal?.code ?? ''} ${r.animal?.ownerName ?? ''} ${r.animal?.farmName ?? ''}`
            }
            empty={
              view === 'COLLECT'
                ? 'No chips to collect.'
                : 'No chips here yet. Select “Receive Chips” to add the chips the office bought.'
            }
            columns={[
              {
                key: 'display',
                header: 'Chip number',
                cell: (r) => <span className="font-mono text-[13.5px]">{r.display}</span>,
              },
              { key: 'kindLabel', header: 'Type' },
              {
                key: 'statusLabel',
                header: 'Status',
                cell: (r) =>
                  r.status === 'IN_USE' && r.animal && r.animal.status !== 'ACTIVE' ? (
                    <Badge tone="orange">To collect ({r.animal.status.toLowerCase()})</Badge>
                  ) : (
                    <Badge tone={STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
                  ),
              },
              {
                key: 'animal',
                header: 'On animal',
                cell: (r) =>
                  r.animal ? (
                    <span>
                      <Link
                        className="link"
                        to={`/animals/${r.animal.id}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.animal.code}
                      </Link>{' '}
                      <span className="text-slate-500">
                        · {r.animal.species} · {r.animal.ownerName}
                      </span>
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  ),
              },
              { key: 'uses', header: 'Times used', cell: (r) => (r.uses ? `${r.uses}×` : 'New') },
              { key: 'batch', header: 'Batch', cell: (r) => r.batch ?? '—' },
              { key: 'receivedAt', header: 'Received', cell: (r) => fmtDate(r.receivedAt) },
            ]}
          />
        </Card>
      )}
      <ReceiveChipsDialog open={receiving} onOpenChange={setReceiving} />
      <ChipDetailDialog id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

/** Chips received from the supplier: scan them one after another, or give the first number and how many. */
function ReceiveChipsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [mode, setMode] = useState<'scan' | 'range'>('scan');
  const [text, setText] = useState('');
  const form = useZodForm(chipReceiveSchema, {});
  useResetOnOpen(open, form, {
    numbers: [],
    first: '',
    count: '',
    kind: 'EAR_TAG',
    batch: '',
    receivedAt: isoDate(),
    remarks: '',
  } as any);
  useEffect(() => {
    if (open) {
      setText('');
      setMode('scan');
    }
  }, [open]);
  const lines = text
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const badLines = lines.filter((x) => !normalizeChip(x)).length;
  const save = useSave<any, { added: number; skipped: number }>('POST', '/api/chips/receive', {
    success: '',
    form,
    offline: false,
    onDone: (r) => {
      const res = r as { added: number; skipped: number };
      toast.success(
        `${res.added} chip(s) added to stock${res.skipped ? `; ${res.skipped} were already in stock` : ''}.`,
      );
      onOpenChange(false);
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Receive Chips"
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="receive-form" type="submit" loading={save.isPending}>
            Add to Stock
          </Button>
        </>
      }
    >
      <form
        id="receive-form"
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit((v) =>
          save.mutate(
            mode === 'scan'
              ? { ...v, numbers: lines, first: undefined, count: undefined }
              : { ...v, numbers: [] },
          ),
        )}
      >
        <Tabs
          value={mode}
          onChange={(m) => {
            setMode(m);
            form.clearErrors();
            if (m === 'range') form.setValue('numbers', []);
            else form.setValue('numbers', lines);
          }}
          tabs={[
            { id: 'scan', label: 'Scan Each Chip' },
            { id: 'range', label: 'Numbered in Order' },
          ]}
        />
        {mode === 'scan' ? (
          <Field
            label="Chip Numbers *"
            error={err(e, 'numbers')}
            hint={
              lines.length
                ? `${lines.length} number(s)${badLines ? ` · ${badLines} not 15 digits` : ''}`
                : 'Scan each chip; the reader puts each number on its own line. You can also type or paste them.'
            }
          >
            <Textarea
              value={text}
              onChange={(ev) => {
                setText(ev.target.value);
                // The form checks the list too (one number per line).
                form.setValue(
                  'numbers',
                  ev.target.value
                    .split(/\n/)
                    .map((x) => x.trim())
                    .filter(Boolean),
                  { shouldDirty: true },
                );
              }}
              rows={7}
              className="font-mono"
              placeholder={'608000012345678\n608000012345679'}
              aria-label="Chip numbers, one per line"
            />
          </Field>
        ) : (
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <Field label="First Chip Number *" error={err(e, 'first')}>
              <Input {...form.register('first')} inputMode="numeric" className="font-mono" />
            </Field>
            <Field label="How Many *" error={err(e, 'count')}>
              <Input type="number" min={1} max={2000} {...form.register('count')} />
            </Field>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Chip Type" error={err(e, 'kind')}>
            <Select {...form.register('kind')}>
              {CHIP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CHIP_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Batch / Delivery No." error={err(e, 'batch')}>
            <Input {...form.register('batch')} />
          </Field>
          <Field label="Date Received *" error={err(e, 'receivedAt')}>
            <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('receivedAt')} />
          </Field>
        </div>
        <Field label="Remarks" error={err(e, 'remarks')}>
          <Textarea {...form.register('remarks')} rows={2} />
        </Field>
      </form>
    </Dialog>
  );
}

/** One chip: where it has been, and marking it damaged, lost or available again. */
function ChipDetailDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { canEdit } = useAuth();
  const qc = useQueryClient();
  const { data } = useApi<ChipDetail>(id ? `/api/chips/${id}` : null);
  const [busy, setBusy] = useState(false);
  const mark = async (status: 'AVAILABLE' | 'DAMAGED' | 'LOST') => {
    if (!data) return;
    setBusy(true);
    try {
      await api.patch(`/api/chips/${data.id}`, { status });
      toast.success(`Chip marked ${status === 'AVAILABLE' ? 'available' : status.toLowerCase()}.`);
      await qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!id}
      onOpenChange={(o) => !o && onClose()}
      title="RFID Chip"
      size="sm"
      guardChanges={false}
    >
      {!data ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="font-mono text-[20px] font-semibold">{data.display}</p>
            <p className="text-[14px] text-slate-600">
              {data.kindLabel} · <Badge tone={STATUS_TONE[data.status]}>{data.statusLabel}</Badge>
              {data.batch ? ` · Batch ${data.batch}` : ''}
              {data.receivedAt ? ` · Received ${fmtDate(data.receivedAt)}` : ''}
            </p>
            {data.remarks && <p className="mt-1 text-[13px] text-slate-500">{data.remarks}</p>}
          </div>
          {data.animal && (
            <p className="text-[14px]">
              <ScanLine className="mr-1 inline h-4 w-4 text-brand-strong" />
              On{' '}
              <Link className="link" to={`/animals/${data.animal.id}`} onClick={onClose}>
                {data.animal.code}
              </Link>{' '}
              · {data.animal.species} · {data.animal.ownerName} · {data.animal.farmName}
            </p>
          )}
          <div>
            <p className="mb-1 text-[13px] font-semibold text-slate-600">Animals that wore this chip</p>
            {data.history.length ? (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-[13.5px]">
                {data.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <Link className="link" to={`/animals/${h.animalId}`} onClick={onClose}>
                      {h.animalCode} · {h.species}
                    </Link>
                    <span className="text-slate-600">
                      {fmtDate(h.attachedAt)} to {h.removedAt ? fmtDate(h.removedAt) : 'now'}
                      {h.removeReasonLabel ? ` · ${h.removeReasonLabel}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] text-slate-500">Never used yet.</p>
            )}
          </div>
          {canEdit && data.status !== 'IN_USE' && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {data.status !== 'AVAILABLE' && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void mark('AVAILABLE')}>
                  Set Available
                </Button>
              )}
              {data.status !== 'DAMAGED' && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void mark('DAMAGED')}>
                  Mark Damaged
                </Button>
              )}
              {data.status !== 'LOST' && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void mark('LOST')}>
                  Mark Lost
                </Button>
              )}
            </div>
          )}
          {data.status === 'IN_USE' && (
            <p className="text-[13px] text-slate-500">
              To take this chip off, open the animal and tap Remove Chip.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
