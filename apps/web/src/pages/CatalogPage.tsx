import { CircleCheck, CircleOff, Pencil, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SERVICE_TYPES, SERVICE_TYPE_LABELS, SPECIES, offeringSchema } from '@livestock/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useResetOnOpen, useSave } from '@/lib/hooks';
import { err, useZodForm } from '@/components/forms';
import { ErrorBox, Loading, PageHeader } from '@/components/page';
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui';

export interface Offering {
  id: number;
  code: string;
  name: string;
  serviceType: string;
  serviceTypeLabel: string;
  description: string | null;
  requirements: string | null;
  fee: number;
  feeLabel: string;
  species: string[];
  ownerCanRequest: boolean;
  isAvailable: boolean;
  availabilityReason: string | null;
  available?: boolean;
  unavailableReason?: string | null;
  outOfSupplies?: boolean;
  supplyItemIds?: number[];
  supplies?: { id: number; name: string; unit: string; onHand: number; status: string }[];
  sortOrder?: number;
  archived?: boolean;
}

/**
 * Service Catalog (Service Availment): the services owners can request, with requirements, fee, the
 * animals each is for, and the supplies it uses. Owners see each one as Available or Temporarily
 * Unavailable; the office switches one off, or it goes off by itself when its supplies run out.
 */
export function CatalogPage() {
  // The catalog is set by the administrator or a veterinarian.
  const { isReviewer: canEdit } = useAuth();
  const { data, isLoading, error } = useApi<Offering[]>('/api/offerings');
  const [editing, setEditing] = useState<Offering | null | 'new'>(null);
  const [toggling, setToggling] = useState<Offering | null>(null);
  return (
    <div>
      <PageHeader
        title="Service Catalog"
        subtitle="The services owners can request in the app, with what to prepare and the fee. Owners only see Available or Temporarily Unavailable."
        actions={
          canEdit && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> Add Service
            </Button>
          )
        }
      />
      {error ? (
        <ErrorBox error={error} />
      ) : isLoading ? (
        <Loading />
      ) : !data?.length ? (
        <Card className="p-6 text-center text-slate-600">No services yet. Select “Add Service”.</Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.map((o) => (
            <Card key={o.id} className="flex flex-col gap-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[16px] font-semibold text-slate-900">{o.name}</p>
                  <p className="text-[13px] text-slate-500">
                    {o.code} · {o.serviceTypeLabel} · {o.feeLabel}
                    {o.species.length ? ` · ${o.species.join(', ')}` : ' · All animals'}
                  </p>
                </div>
                {o.isAvailable ? (
                  <Badge tone="green">Available</Badge>
                ) : (
                  <Badge tone="amber">Temporarily Unavailable</Badge>
                )}
              </div>
              {!o.isAvailable && <p className="text-[13.5px] text-amber-800">{o.availabilityReason}</p>}
              {o.description && <p className="text-[14px] text-slate-700">{o.description}</p>}
              {o.requirements && (
                <p className="text-[13.5px] text-slate-600">
                  <b className="font-medium text-slate-800">Owner prepares:</b> {o.requirements}
                </p>
              )}
              <p className="text-[13px] text-slate-500">
                Supplies:{' '}
                {o.supplies?.length
                  ? o.supplies.map((s) => `${s.name} (${s.onHand} ${s.unit})`).join(', ')
                  : 'none linked'}
                {!o.ownerCanRequest && ' · Office only (owners cannot request it)'}
              </p>
              {canEdit && (
                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" onClick={() => setEditing(o)}>
                    <Pencil /> Edit
                  </Button>
                  {o.available ? (
                    <Button size="sm" variant="outline" onClick={() => setToggling(o)}>
                      <CircleOff /> Mark Unavailable
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setToggling(o)}>
                      <CircleCheck /> Mark Available
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <OfferingDialog offering={editing} onClose={() => setEditing(null)} />
      <AvailabilityDialog offering={toggling} onClose={() => setToggling(null)} />
    </div>
  );
}

function OfferingDialog({ offering, onClose }: { offering: Offering | null | 'new'; onClose: () => void }) {
  const open = offering !== null;
  const editing = offering && offering !== 'new' ? offering : null;
  const supplies = useApi<{ id: number; name: string; unit: string; archived: boolean }[]>(
    open ? '/api/supplies' : null,
  );
  const form = useZodForm(offeringSchema, {});
  const [species, setSpecies] = useState<string[]>([]);
  const [items, setItems] = useState<number[]>([]);
  useResetOnOpen(open, form, {
    name: editing?.name ?? '',
    serviceType: editing?.serviceType ?? '',
    description: editing?.description ?? '',
    requirements: editing?.requirements ?? '',
    fee: editing ? String(editing.fee) : '0',
    sortOrder: editing ? String(editing.sortOrder ?? 0) : '0',
    ownerCanRequest: editing?.ownerCanRequest ?? true,
    available: editing?.available ?? true,
  } as any);
  useEffect(() => {
    if (!open) return;
    setSpecies(editing?.species ?? []);
    setItems(editing?.supplyItemIds ?? []);
  }, [open, editing]);
  const save = useSave<any>(
    editing ? 'PATCH' : 'POST',
    editing ? `/api/offerings/${editing.id}` : '/api/offerings',
    {
      success: editing ? 'Service updated.' : 'Service added to the catalog.',
      form,
      onDone: onClose,
    },
  );
  const e = form.formState.errors;
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? `Edit ${editing.name}` : 'Add a Service'}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button form="offering-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="offering-form"
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit((v) => save.mutate({ ...v, species, supplyItemIds: items }))}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name of the Service *" error={err(e, 'name')}>
            <Input {...form.register('name')} placeholder="e.g. Castration of piglets" />
          </Field>
          <Field label="Kind of Service *" error={err(e, 'serviceType')} hint="The kind of record it makes">
            <Select {...form.register('serviceType')}>
              <option value="">Select…</option>
              {SERVICE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SERVICE_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Fee (₱)" error={err(e, 'fee')} hint="0 if free">
            <Input type="number" min={0} step="0.01" inputMode="decimal" {...form.register('fee')} />
          </Field>
          <Field label="Order in the List" error={err(e, 'sortOrder')}>
            <Input type="number" min={0} {...form.register('sortOrder')} />
          </Field>
        </div>
        <Field label="Description" error={err(e, 'description')}>
          <Textarea rows={2} {...form.register('description')} />
        </Field>
        <Field label="What the Owner Must Prepare" error={err(e, 'requirements')}>
          <Textarea
            rows={2}
            {...form.register('requirements')}
            placeholder="e.g. Pen the animals before 8 AM."
          />
        </Field>
        <Field label="For These Animals" hint="None checked = all animals">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {SPECIES.map((s) => (
              <Checkbox
                key={s}
                label={s}
                checked={species.includes(s)}
                onChange={() => setSpecies((l) => toggle(l, s))}
              />
            ))}
          </div>
        </Field>
        <Field
          label="Supplies It Uses"
          error={err(e, 'supplyItemIds')}
          hint="When all of these run out, owners see the service as temporarily unavailable."
        >
          {supplies.isLoading ? (
            <p className="text-[13px] text-slate-500">Loading the Inventory…</p>
          ) : !supplies.data?.filter((x) => !x.archived).length ? (
            <p className="text-[13px] text-slate-500">No items in the Inventory yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {supplies.data
                .filter((x) => !x.archived)
                .map((x) => (
                  <Checkbox
                    key={x.id}
                    label={x.name}
                    checked={items.includes(x.id)}
                    onChange={() => setItems((l) => toggle(l, x.id))}
                  />
                ))}
            </div>
          )}
        </Field>
        <Checkbox
          label="Owners can request it in the app"
          checked={!!form.watch('ownerCanRequest')}
          onChange={(v) => form.setValue('ownerCanRequest', v as any, { shouldDirty: true })}
        />
      </form>
    </Dialog>
  );
}

function AvailabilityDialog({ offering, onClose }: { offering: Offering | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setProblem(null);
  }, [offering]);
  if (!offering) return null;
  const turnOff = offering.available;
  const submit = async () => {
    if (turnOff && !reason.trim()) return setProblem('Tell owners why (they see this)');
    setBusy(true);
    try {
      await api.patch(`/api/offerings/${offering.id}`, {
        available: !turnOff,
        unavailableReason: turnOff ? reason.trim() : undefined,
      });
      toast.success(
        turnOff
          ? `${offering.name} is marked temporarily unavailable.`
          : `${offering.name} is available again.`,
      );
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
      title={turnOff ? `Mark ${offering.name} Unavailable` : `Mark ${offering.name} Available`}
      size="sm"
      guardChanges={false}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Confirm
          </Button>
        </>
      }
    >
      {turnOff ? (
        <Field label="Reason (owners see this) *" error={problem ?? undefined}>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select…</option>
            <option>No veterinarian available this week</option>
            <option>Supplies are being restocked</option>
            <option>The team is on a vaccination drive</option>
            <option>Suspended during a disease outbreak</option>
          </Select>
        </Field>
      ) : (
        <p className="text-[14px] text-slate-700">
          Owners can request {offering.name} again.
          {offering.outOfSupplies &&
            ' Its supplies are still out of stock, so owners will still see it as unavailable until stock is received.'}
        </p>
      )}
      {!turnOff && problem && <p className="mt-2 text-[14px] text-red-600">{problem}</p>}
    </Dialog>
  );
}
