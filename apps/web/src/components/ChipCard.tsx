import { AlertTriangle, ScanLine } from 'lucide-react';
import { useEffect } from 'react';
import {
  CHIP_AFTER,
  CHIP_AFTER_LABELS,
  CHIP_KINDS,
  CHIP_KIND_LABELS,
  CHIP_REMOVE_REASONS,
  CHIP_REMOVE_REASON_LABELS,
  MIN_DATE,
  chipAttachSchema,
  chipRemoveSchema,
  fmtDate,
  isoDate,
  type ChipKind,
} from '@livestock/shared';
import { useAuth } from '@/lib/auth';
import { useResetOnOpen, useSave } from '@/lib/hooks';
import { err, useZodForm } from './forms';
import { ChipInput } from './ChipInput';
import { Badge, Button, Card, CardHeader, Dialog, Field, Input, Select, Textarea } from './ui';

export interface ChipHistoryRow {
  id: number;
  chipNumber: string;
  chipDisplay: string;
  attachedAt: string;
  attachedBy: string | null;
  removedAt: string | null;
  removedBy: string | null;
  removeReasonLabel: string | null;
  remarks: string | null;
}

/** The RFID chip on an animal: put one on, take it off (for reuse), and every chip it wore. */
export function ChipCard({
  animal,
  history,
  dialog,
  setDialog,
}: {
  animal: {
    id: number;
    code: string;
    status: string;
    chipNumber?: string | null;
    chipDisplay?: string | null;
    chipKind?: string | null;
  };
  history: ChipHistoryRow[];
  dialog: null | 'chip-on' | 'chip-off';
  setDialog: (d: null | 'chip-on' | 'chip-off') => void;
}) {
  const { canEdit } = useAuth();
  const current = history.find((h) => !h.removedAt && h.chipNumber === animal.chipNumber);
  const gone = animal.status === 'DECEASED' || animal.status === 'SLAUGHTERED';
  return (
    <Card className="mt-4">
      <CardHeader
        title="RFID Chip"
        actions={
          canEdit &&
          (animal.chipNumber ? (
            <Button size="sm" variant="outline" onClick={() => setDialog('chip-off')}>
              Remove Chip
            </Button>
          ) : (
            animal.status === 'ACTIVE' && (
              <Button size="sm" onClick={() => setDialog('chip-on')}>
                <ScanLine /> Put On Chip
              </Button>
            )
          ))
        }
      />
      <div className="space-y-3 px-4 py-4">
        {animal.chipNumber ? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-mono text-[20px] font-semibold tracking-wide text-slate-900">
              {animal.chipDisplay}
            </span>
            <span className="text-[14px] text-slate-600">
              {CHIP_KIND_LABELS[animal.chipKind as ChipKind] ?? animal.chipKind}
              {current ? ` · since ${fmtDate(current.attachedAt)}` : ''}
              {current?.attachedBy ? ` · by ${current.attachedBy}` : ''}
            </span>
          </div>
        ) : (
          <p className="text-[14px] text-slate-500">
            No chip yet.{' '}
            {animal.status === 'ACTIVE'
              ? 'Scan or type the chip number to put one on. The animal can then be found by scanning.'
              : ''}
          </p>
        )}
        {animal.chipNumber && gone && (
          <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[13.5px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This animal is recorded as {animal.status.toLowerCase()}. Collect the chip, then tap Remove Chip
            so it goes back to stock for reuse.
          </p>
        )}
        {history.length > 0 && (
          <div>
            <p className="mb-1 text-[13px] font-semibold text-slate-600">Chip history</p>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-[13.5px]">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="font-mono">{h.chipDisplay}</span>
                  <span className="text-slate-600">
                    {fmtDate(h.attachedAt)} to {h.removedAt ? fmtDate(h.removedAt) : 'now'}
                    {h.removeReasonLabel ? ` · ${h.removeReasonLabel}` : ''}
                  </span>
                  {!h.removedAt && <Badge tone="green">On this animal</Badge>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <ChipOnDialog
        open={dialog === 'chip-on'}
        onOpenChange={(o) => setDialog(o ? 'chip-on' : null)}
        animal={animal}
      />
      <ChipOffDialog
        open={dialog === 'chip-off'}
        onOpenChange={(o) => setDialog(o ? 'chip-off' : null)}
        animal={animal}
        since={current?.attachedAt}
      />
    </Card>
  );
}

function ChipOnDialog({
  open,
  onOpenChange,
  animal,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  animal: { id: number; code: string };
}) {
  const form = useZodForm(chipAttachSchema, {});
  useResetOnOpen(open, form, { number: '', kind: 'EAR_TAG', date: isoDate(), remarks: '' } as any);
  const save = useSave<any>('POST', `/api/animals/${animal.id}/chip`, {
    success: `Chip put on ${animal.code}.`,
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  useEffect(() => {
    if (open) setTimeout(() => form.setFocus('number'), 80);
  }, [open, form]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Put On Chip · ${animal.code}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="chip-on-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="chip-on-form"
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field
          label="Chip Number *"
          error={err(e, 'number')}
          hint="Scan the chip with the reader, or type the number printed on the tag. A returned chip from stock can be used again."
        >
          <ChipInput {...form.register('number')} current={form.watch('number')} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Chip Type" error={err(e, 'kind')}>
            <Select {...form.register('kind')}>
              {CHIP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CHIP_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date Chipped *" error={err(e, 'date')}>
            <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
          </Field>
        </div>
        <Field label="Remarks" error={err(e, 'remarks')}>
          <Textarea {...form.register('remarks')} rows={2} />
        </Field>
      </form>
    </Dialog>
  );
}

function ChipOffDialog({
  open,
  onOpenChange,
  animal,
  since,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  animal: { id: number; code: string; status: string; chipDisplay?: string | null };
  since?: string;
}) {
  const form = useZodForm(chipRemoveSchema, {});
  const reason = animal.status === 'DECEASED' ? 'DIED' : animal.status === 'SLAUGHTERED' ? 'SLAUGHTERED' : '';
  useResetOnOpen(open, form, { reason, after: reason ? 'REUSE' : '', date: isoDate(), remarks: '' } as any);
  const save = useSave<any>('POST', `/api/animals/${animal.id}/chip/remove`, {
    success: 'Chip removed.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const picked = form.watch('reason');
  // Removing the chip because the animal died or was slaughtered also records that on the animal.
  const marks =
    (picked === 'DIED' || picked === 'SLAUGHTERED') &&
    (animal.status === 'ACTIVE' || animal.status === 'MISSING');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Remove Chip · ${animal.code}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="chip-off-form" type="submit" loading={save.isPending}>
            Remove Chip
          </Button>
        </>
      }
    >
      <form
        id="chip-off-form"
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <p className="font-mono text-[16px] font-semibold">{animal.chipDisplay}</p>
        <Field label="Why Is It Removed? *" error={err(e, 'reason')}>
          <Select {...form.register('reason')} aria-invalid={!!e.reason}>
            <option value="">Select…</option>
            {CHIP_REMOVE_REASONS.map((r) => (
              <option key={r} value={r}>
                {CHIP_REMOVE_REASON_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        {marks && (
          <p
            role="note"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[14px] text-amber-900"
          >
            {animal.code} will also be marked {picked === 'DIED' ? 'dead' : 'slaughtered'}: it leaves the
            active list and its farm&apos;s head count goes down by 1.
          </p>
        )}
        <Field
          label="What Happens to the Chip? *"
          error={err(e, 'after')}
          hint="A returned chip goes back to Chip Stock and can be put on another animal."
        >
          <Select {...form.register('after')} aria-invalid={!!e.after}>
            <option value="">Select…</option>
            {CHIP_AFTER.map((r) => (
              <option key={r} value={r}>
                {CHIP_AFTER_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date Removed *" error={err(e, 'date')}>
          <Input type="date" min={since ?? MIN_DATE} max={isoDate()} {...form.register('date')} />
        </Field>
        <Field label="Remarks" error={err(e, 'remarks')}>
          <Textarea {...form.register('remarks')} rows={2} />
        </Field>
      </form>
    </Dialog>
  );
}
