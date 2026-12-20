import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  PackageMinus,
  PackagePlus,
  Pencil,
  Plus,
  TrendingUp,
  Users,
  Printer,
  Send,
  Undo2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import {
  MIN_DATE,
  SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
  SUPPLY_ADJUST_TYPES,
  SUPPLY_CATEGORIES,
  SUPPLY_CATEGORY_LABELS,
  SUPPLY_MOVEMENT_LABELS,
  SUPPLY_UNITS,
  fmtDate,
  fmtNumber,
  isoDate,
  supplyAdjustSchema,
  supplyItemSchema,
  supplyReceiveSchema,
  type ServiceType,
  type SupplyCategory,
  BARANGAYS,
  ISSUE_TO,
  ISSUE_TO_LABELS,
  supplyIssueSchema,
  supplyReturnSchema,
} from '@livestock/shared';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useResetOnOpen, useSave } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { FormChoice, useStaffNames } from '@/components/ChoiceInput';
import { DataTable } from '@/components/DataTable';
import { err, useZodForm } from '@/components/forms';
import { ErrorBox, Loading, PageHeader, StatCard } from '@/components/page';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Field,
  Input,
  Select,
  Textarea,
  type Tone,
} from '@/components/ui';
import { productsFor } from '@/dialogs/services';
import { openPrint } from '@/components/Qr';

interface StockRow {
  id: number;
  code: string;
  name: string;
  category: SupplyCategory;
  unit: string;
  perHead: number;
  serviceType: string | null;
  productName: string | null;
  reorderLevel: number;
  remarks: string | null;
  archived: boolean;
  onHand: number;
  expiredQty: number;
  expiringSoonQty: number;
  nextExpiry: string | null;
  status: 'OK' | 'LOW' | 'OUT';
  headsLeft: number | null;
}
interface StockDetail extends StockRow {
  lots: {
    id: number;
    lotNo: string | null;
    received: number;
    remaining: number;
    expiry: string | null;
    receivedAt: string;
    source: string | null;
  }[];
  movements: {
    id: number;
    type: string;
    typeLabel: string;
    quantity: number;
    date: string;
    lotNo: string | null;
    issuedTo?: string | null;
    note: string | null;
    by: string | null;
  }[];
}
const STATUS: Record<StockRow['status'], { label: string; tone: Tone }> = {
  OK: { label: 'In stock', tone: 'green' },
  LOW: { label: 'Low — reorder', tone: 'amber' },
  OUT: { label: 'Out of stock', tone: 'red' },
};
const qty = (n: number, unit: string) => `${fmtNumber(Math.round(n * 100) / 100)} ${unit}`;

/** Inventory (Logistics): vaccines, dewormers, medicines and consumables in stock. */
export function InventoryPage() {
  const { canEdit } = useAuth();
  const [adding, setAdding] = useState(false);
  // ?item=ID opens an item (from scanning its QR label); &do=receive|issue opens that step.
  const [params, setParams] = useSearchParams();
  const [openId, setOpenIdState] = useState<number | null>(Number(params.get('item')) || null);
  const startWith = (params.get('do') as 'receive' | 'issue' | null) ?? null;
  const itemParam = Number(params.get('item')) || null;
  useEffect(() => {
    if (itemParam) setOpenIdState(itemParam);
  }, [itemParam, startWith]);
  const setOpenId = (id: number | null) => {
    setOpenIdState(id);
    if (!id && params.get('item')) setParams({}, { replace: true });
  };
  const [filter, setFilter] = useState<'' | 'LOW' | 'EXPIRING'>('');
  const { data, isLoading, error } = useApi<StockRow[]>('/api/supplies');
  const rows = (data ?? []).filter((r) =>
    filter === 'LOW'
      ? r.status !== 'OK'
      : filter === 'EXPIRING'
        ? r.expiringSoonQty > 0 || r.expiredQty > 0
        : true,
  );
  const low = data?.filter((r) => r.status !== 'OK').length ?? 0;
  const expiring = data?.filter((r) => r.expiringSoonQty > 0 || r.expiredQty > 0).length ?? 0;
  return (
    <div>
      <PageHeader
        title="Inventory"
        subtitle="Supplies in stock. Stock goes down by itself when a service is recorded with the product, oldest expiry first."
        actions={
          <>
            {!!data?.length && (
              <Button
                variant="outline"
                onClick={() => openPrint({ supplyIds: data.filter((r) => !r.archived).map((r) => r.id) })}
              >
                <Printer /> Print QR Labels
              </Button>
            )}
            {canEdit && (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add Item
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Items"
          value={data?.length ?? '—'}
          icon={Boxes}
          onClick={() => setFilter('')}
          active={filter === ''}
        />
        <StatCard
          label="Low or Out"
          value={low}
          icon={AlertTriangle}
          tone="red"
          onClick={() => setFilter('LOW')}
          active={filter === 'LOW'}
        />
        <StatCard
          label="Expired or Expiring (60 days)"
          value={expiring}
          icon={CalendarClock}
          tone="orange"
          onClick={() => setFilter('EXPIRING')}
          active={filter === 'EXPIRING'}
        />
        <StatCard
          label="Supply Forecast"
          value="Next 90 days"
          icon={TrendingUp}
          tone="blue"
          to="/supplies/forecast"
        />
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : (
        <Card>
          <DataTable
            rows={rows}
            loading={isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpenId(r.id)}
            mobileTitle="name"
            searchText={(r) =>
              `${r.code} ${r.name} ${r.productName ?? ''} ${SUPPLY_CATEGORY_LABELS[r.category]}`
            }
            empty="No supplies yet. Select “Add Item” for each vaccine, dewormer or medicine the office keeps."
            columns={[
              { key: 'code', header: 'Code' },
              {
                key: 'name',
                header: 'Item',
                cell: (r) => (
                  <span>
                    <b className="font-medium text-slate-900">{r.name}</b>
                    <span className="block text-[12.5px] text-slate-500">
                      {SUPPLY_CATEGORY_LABELS[r.category]}
                    </span>
                  </span>
                ),
              },
              {
                key: 'onHand',
                header: 'On hand',
                cell: (r) => (
                  <span>
                    {qty(r.onHand, r.unit)}
                    {r.headsLeft != null && r.serviceType && (
                      <span className="block text-[12.5px] text-slate-500">
                        enough for {fmtNumber(r.headsLeft)} head
                      </span>
                    )}
                  </span>
                ),
              },
              { key: 'reorderLevel', header: 'Reorder at', cell: (r) => qty(r.reorderLevel, r.unit) },
              {
                key: 'nextExpiry',
                header: 'Next expiry',
                cell: (r) =>
                  r.expiredQty > 0 ? (
                    <Badge tone="red">{qty(r.expiredQty, r.unit)} expired</Badge>
                  ) : r.nextExpiry ? (
                    <span className={cn(r.expiringSoonQty > 0 && 'font-medium text-amber-700')}>
                      {fmtDate(r.nextExpiry)}
                    </span>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>,
              },
            ]}
          />
        </Card>
      )}
      <ItemDialog open={adding} onOpenChange={setAdding} />
      <ItemDetailDialog id={openId} onClose={() => setOpenId(null)} startWith={startWith} />
    </div>
  );
}

function ItemDialog({
  open,
  onOpenChange,
  item,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item?: StockRow;
}) {
  const form = useZodForm(supplyItemSchema, {});
  useResetOnOpen(open, form, {
    name: item?.name ?? '',
    category: item?.category ?? '',
    unit: item?.unit ?? 'dose',
    perHead: String(item?.perHead ?? 1),
    serviceType: item?.serviceType ?? '',
    productName: item?.productName ?? '',
    reorderLevel: String(item?.reorderLevel ?? 0),
    remarks: item?.remarks ?? '',
  } as any);
  const save = useSave<any>(item ? 'PATCH' : 'POST', item ? `/api/supplies/${item.id}` : '/api/supplies', {
    success: item ? 'Item updated.' : 'Item added. Receive its stock next.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const svc = form.watch('serviceType') as ServiceType | '';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={item ? `Edit ${item.code}` : 'Add Item'}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="item-form" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="item-form"
        noValidate
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label="Name *" error={err(e, 'name')} className="sm:col-span-2">
          <Input {...form.register('name')} placeholder="e.g. Albendazole 10% oral suspension" />
        </Field>
        <Field label="Kind of Supply *" error={err(e, 'category')}>
          <Select {...form.register('category')} aria-invalid={!!e.category}>
            <option value="">Select…</option>
            {SUPPLY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {SUPPLY_CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Counted In *" error={err(e, 'unit')}>
          <FormChoice form={form} name="unit" options={SUPPLY_UNITS} />
        </Field>
        <Field
          label="Used for This Service"
          error={err(e, 'serviceType')}
          hint="Stock goes down when this service is recorded."
        >
          <Select {...form.register('serviceType')}>
            <option value="">Not linked to a service</option>
            {SERVICE_TYPES.map((t) => (
              <option key={t} value={t}>
                {SERVICE_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Product Name on Service Records"
          error={err(e, 'productName')}
          hint="As chosen in the Record Service form."
        >
          <FormChoice form={form} name="productName" options={svc ? productsFor(svc) : []} />
        </Field>
        <Field
          label="Used per Head *"
          error={err(e, 'perHead')}
          hint={`In ${form.watch('unit') || 'units'} (e.g. 2 ml per goat)`}
        >
          <Input type="number" step="any" min={0} {...form.register('perHead')} />
        </Field>
        <Field label="Reorder When Stock Is At" error={err(e, 'reorderLevel')}>
          <Input type="number" min={0} {...form.register('reorderLevel')} />
        </Field>
        <Field label="Remarks" error={err(e, 'remarks')} className="sm:col-span-2">
          <Textarea rows={2} {...form.register('remarks')} />
        </Field>
      </form>
    </Dialog>
  );
}

function ItemDetailDialog({
  id,
  onClose,
  startWith,
}: {
  id: number | null;
  onClose: () => void;
  startWith?: 'receive' | 'issue' | null;
}) {
  const { canEdit } = useAuth();
  const qc = useQueryClient();
  const { data } = useApi<StockDetail>(id ? `/api/supplies/${id}` : null);
  const issued = useApi<{ issuedTo: string; activityId: number | null; out: number }[]>(
    id ? `/api/supplies/${id}/issued` : null,
  );
  const [dlg, setDlg] = useState<null | 'receive' | 'adjust' | 'edit' | 'issue' | 'return'>(null);
  const started = useRef(false);
  useEffect(() => {
    started.current = false;
  }, [id, startWith]);
  useEffect(() => {
    if (data && startWith && canEdit && !started.current) {
      started.current = true;
      setDlg(startWith);
    }
  }, [data, startWith, canEdit]);
  const archive = async () => {
    if (!data || !confirm(`${data.archived ? 'Bring back' : 'Archive'} ${data.name}? Its history is kept.`))
      return;
    try {
      await api.patch(`/api/supplies/${data.id}`, { archived: !data.archived });
      toast.success(data.archived ? 'Item brought back.' : 'Item archived.');
      await qc.invalidateQueries();
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save.');
    }
  };
  return (
    <>
      <Dialog
        open={!!id && !dlg}
        onOpenChange={(o) => !o && onClose()}
        title={data ? `${data.code}: ${data.name}` : 'Supply'}
        size="lg"
        guardChanges={false}
      >
        {!data ? (
          <Loading />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[22px] font-semibold">{qty(data.onHand, data.unit)}</span>
              <Badge tone={STATUS[data.status].tone}>{STATUS[data.status].label}</Badge>
              <span className="text-[13.5px] text-slate-600">
                {SUPPLY_CATEGORY_LABELS[data.category]} · reorder at {qty(data.reorderLevel, data.unit)}
                {data.serviceType
                  ? ` · ${data.perHead} ${data.unit} per head for ${SERVICE_TYPE_LABELS[data.serviceType as ServiceType]}${data.productName ? ` (${data.productName})` : ''}`
                  : ''}
              </span>
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setDlg('receive')}>
                  <PackagePlus /> Receive Stock
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDlg('adjust')}
                  disabled={!data.lots.length}
                >
                  <PackageMinus /> Expired, Damaged or Count
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDlg('issue')}
                  disabled={data.onHand <= 0}
                >
                  <Send /> Issue
                </Button>
                {!!issued.data?.length && (
                  <Button size="sm" variant="outline" onClick={() => setDlg('return')}>
                    <Undo2 /> Return Unused
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => setDlg('edit')}>
                  <Pencil /> Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => openPrint({ supplyIds: data.id })}>
                  <Printer /> QR Label
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void archive()}>
                  {data.archived ? 'Bring Back' : 'Archive'}
                </Button>
              </div>
            )}
            {!!issued.data?.length && (
              <div>
                <p className="mb-1 text-[13px] font-semibold text-slate-600">Issued and Not Yet Returned</p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-[13.5px]">
                  {issued.data.map((r) => (
                    <li key={r.issuedTo} className="flex justify-between gap-2 px-3 py-2">
                      <span>{r.issuedTo}</span>
                      <b>{qty(r.out, data.unit)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <p className="mb-1 text-[13px] font-semibold text-slate-600">Deliveries (lots)</p>
              {data.lots.length ? (
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-[13.5px]">
                  {data.lots.map((l) => (
                    <li key={l.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span>
                        {l.lotNo ? `Lot ${l.lotNo}` : 'No lot no.'} · received {fmtDate(l.receivedAt)}
                        {l.source ? ` · ${l.source}` : ''}
                      </span>
                      <span
                        className={cn(
                          l.expiry && l.expiry < isoDate() && l.remaining > 0 && 'font-medium text-red-600',
                        )}
                      >
                        {qty(l.remaining, data.unit)} of {qty(l.received, data.unit)} left
                        {l.expiry ? ` · expires ${fmtDate(l.expiry)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[14px] text-slate-500">No stock received yet.</p>
              )}
            </div>
            <div>
              <p className="mb-1 text-[13px] font-semibold text-slate-600">Stock changes</p>
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-[13.5px]">
                {data.movements.map((m) => (
                  <li key={m.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <span>
                      {fmtDate(m.date)} · {m.typeLabel}
                      {m.issuedTo ? <span className="font-medium"> · {m.issuedTo}</span> : null}
                      {m.note ? <span className="text-slate-500"> · {m.note}</span> : null}
                    </span>
                    <b className={m.quantity < 0 ? 'text-red-700' : 'text-brand-strong'}>
                      {m.quantity > 0 ? '+' : ''}
                      {qty(m.quantity, data.unit)}
                    </b>
                  </li>
                ))}
                {!data.movements.length && <li className="px-3 py-2 text-slate-500">None yet.</li>}
              </ul>
            </div>
          </div>
        )}
      </Dialog>
      {data && (
        <>
          <ReceiveDialog
            open={dlg === 'receive'}
            onOpenChange={(o) => setDlg(o ? 'receive' : null)}
            item={data}
          />
          <AdjustDialog
            open={dlg === 'adjust'}
            onOpenChange={(o) => setDlg(o ? 'adjust' : null)}
            item={data}
          />
          <ItemDialog open={dlg === 'edit'} onOpenChange={(o) => setDlg(o ? 'edit' : null)} item={data} />
          <IssueDialog open={dlg === 'issue'} onOpenChange={(o) => setDlg(o ? 'issue' : null)} item={data} />
          <ReturnDialog
            open={dlg === 'return'}
            onOpenChange={(o) => setDlg(o ? 'return' : null)}
            item={data}
            places={issued.data ?? []}
          />
        </>
      )}
    </>
  );
}

function ReceiveDialog({
  open,
  onOpenChange,
  item,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item: StockRow;
}) {
  const form = useZodForm(supplyReceiveSchema, {});
  useResetOnOpen(open, form, {
    quantity: '',
    lotNo: '',
    expiry: '',
    receivedAt: isoDate(),
    source: '',
  } as any);
  const save = useSave<any>('POST', `/api/supplies/${item.id}/receive`, {
    success: 'Stock received.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Receive Stock · ${item.name}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="receive-stock" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="receive-stock"
        noValidate
        className="grid grid-cols-2 gap-3"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label={`Quantity (${item.unit}) *`} error={err(e, 'quantity')}>
          <Input type="number" step="any" min={0} {...form.register('quantity')} />
        </Field>
        <Field label="Lot No." error={err(e, 'lotNo')}>
          <Input {...form.register('lotNo')} />
        </Field>
        <Field label="Expiry Date" error={err(e, 'expiry')}>
          <Input type="date" min={isoDate()} {...form.register('expiry')} />
        </Field>
        <Field label="Date Received *" error={err(e, 'receivedAt')}>
          <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('receivedAt')} />
        </Field>
        <Field
          label="From"
          error={err(e, 'source')}
          className="col-span-2"
          hint="e.g. DA–BAI, city budget, donation"
        >
          <Input {...form.register('source')} />
        </Field>
      </form>
    </Dialog>
  );
}

function AdjustDialog({
  open,
  onOpenChange,
  item,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item: StockDetail;
}) {
  const form = useZodForm(supplyAdjustSchema, {});
  useResetOnOpen(open, form, { type: '', quantity: '', lotId: '', date: isoDate(), note: '' } as any);
  const save = useSave<any>('POST', `/api/supplies/${item.id}/adjust`, {
    success: 'Stock updated.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const type = form.watch('type');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Change Stock · ${item.name}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="adjust-stock" type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="adjust-stock"
        noValidate
        className="space-y-3"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label="What Happened? *" error={err(e, 'type')}>
          <Select {...form.register('type')} aria-invalid={!!e.type}>
            <option value="">Select…</option>
            {SUPPLY_ADJUST_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'USE' ? 'Used outside a service record' : SUPPLY_MOVEMENT_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={type === 'COUNT' ? 'Lot Counted *' : 'Lot'} error={err(e, 'lotId')}>
          <Select {...form.register('lotId')}>
            <option value="">{type === 'COUNT' ? 'Select…' : 'Oldest expiry first'}</option>
            {item.lots
              .filter((l) => l.remaining > 0 || type === 'COUNT')
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lotNo ? `Lot ${l.lotNo}` : 'No lot no.'} · {qty(l.remaining, item.unit)} left
                  {l.expiry ? ` · exp. ${fmtDate(l.expiry)}` : ''}
                </option>
              ))}
          </Select>
        </Field>
        <Field
          label={type === 'COUNT' ? `Actual Count Now (${item.unit}) *` : `Quantity (${item.unit}) *`}
          error={err(e, 'quantity')}
        >
          <Input type="number" step="any" min={0} {...form.register('quantity')} />
        </Field>
        <Field label="Date *" error={err(e, 'date')}>
          <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
        </Field>
        <Field label="Note" error={err(e, 'note')}>
          <Input {...form.register('note')} />
        </Field>
      </form>
    </Dialog>
  );
}

/** Release stock to an activity, a barangay or a team (oldest expiry first). */
function IssueDialog({
  open,
  onOpenChange,
  item,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item: StockDetail;
}) {
  const acts = useApi<
    { id: number; code: string; title: string; date: string; status: string; barangay: string }[]
  >(open ? '/api/activities' : null);
  const staff = useStaffNames();
  const form = useZodForm(supplyIssueSchema, {});
  useResetOnOpen(open, form, {
    quantity: '',
    date: isoDate(),
    toKind: '',
    activityId: '',
    barangay: '',
    team: '',
    note: '',
  } as any);
  const save = useSave<any>('POST', `/api/supplies/${item.id}/issue`, {
    success: 'Stock issued.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  const kind = form.watch('toKind');
  const open_ = (acts.data ?? []).filter((a) => a.status !== 'CANCELLED' && a.status !== 'COMPLETED');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Issue · ${item.name}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="issue-stock" type="submit" loading={save.isPending}>
            Issue
          </Button>
        </>
      }
    >
      <form
        id="issue-stock"
        noValidate
        className="space-y-3"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <p className="text-[14px] text-slate-600">
          {qty(item.onHand, item.unit)} in the storeroom. Stock with the earliest expiry goes out first.
        </p>
        <Field label="Issued To *" error={err(e, 'toKind')}>
          <Select {...form.register('toKind')}>
            <option value="">Select…</option>
            {ISSUE_TO.map((k) => (
              <option key={k} value={k}>
                {ISSUE_TO_LABELS[k]}
              </option>
            ))}
          </Select>
        </Field>
        {kind === 'ACTIVITY' && (
          <Field label="Activity *" error={err(e, 'activityId')}>
            <Select {...form.register('activityId')}>
              <option value="">Select…</option>
              {open_.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.title} · {fmtDate(a.date)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {kind === 'BARANGAY' && (
          <Field label="Barangay *" error={err(e, 'barangay')}>
            <Select {...form.register('barangay')}>
              <option value="">Select…</option>
              {BARANGAYS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          </Field>
        )}
        {kind === 'TEAM' && (
          <Field label="Team or Staff *" error={err(e, 'team')}>
            <FormChoice form={form} name="team" options={staff} placeholder="Select staff…" />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Quantity (${item.unit}) *`} error={err(e, 'quantity')}>
            <Input type="number" step="any" min={0} {...form.register('quantity')} />
          </Field>
          <Field label="Date *" error={err(e, 'date')}>
            <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
          </Field>
        </div>
        <Field label="Note" error={err(e, 'note')}>
          <Input {...form.register('note')} />
        </Field>
      </form>
    </Dialog>
  );
}

/** Unused stock brought back from where it was issued. */
function ReturnDialog({
  open,
  onOpenChange,
  item,
  places,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item: StockDetail;
  places: { issuedTo: string; out: number }[];
}) {
  const form = useZodForm(supplyReturnSchema, {});
  useResetOnOpen(open, form, {
    issuedTo: places.length === 1 ? places[0].issuedTo : '',
    quantity: '',
    date: isoDate(),
    note: '',
  } as any);
  const save = useSave<any>('POST', `/api/supplies/${item.id}/return-issued`, {
    success: 'Returned to the storeroom.',
    form,
    offline: false,
    onDone: () => onOpenChange(false),
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Return Unused · ${item.name}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button form="return-stock" type="submit" loading={save.isPending}>
            Return
          </Button>
        </>
      }
    >
      <form
        id="return-stock"
        noValidate
        className="space-y-3"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label="Returned From *" error={err(e, 'issuedTo')}>
          <Select {...form.register('issuedTo')}>
            <option value="">Select…</option>
            {places.map((p) => (
              <option key={p.issuedTo} value={p.issuedTo}>
                {p.issuedTo} ({qty(p.out, item.unit)} out)
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Quantity (${item.unit}) *`} error={err(e, 'quantity')}>
            <Input type="number" step="any" min={0} {...form.register('quantity')} />
          </Field>
          <Field label="Date *" error={err(e, 'date')}>
            <Input type="date" min={MIN_DATE} max={isoDate()} {...form.register('date')} />
          </Field>
        </div>
        <Field label="Note" error={err(e, 'note')}>
          <Input {...form.register('note')} />
        </Field>
      </form>
    </Dialog>
  );
}

interface ForecastRow extends StockRow {
  avgMonthly: number;
  expected30: number;
  expected60: number;
  expected90: number;
  runsOutOn: string | null;
  reorder: number;
  sources: string[];
}

/** Supply Forecast (Logistics): what the next 30, 60 and 90 days will likely use, and what to reorder. */
export function ForecastPage() {
  const { data, isLoading, error } = useApi<ForecastRow[]>('/api/supplies/forecast');
  const [open, setOpen] = useState<number | null>(null);
  const toOrder = (data ?? []).filter((r) => r.reorder > 0);
  return (
    <div>
      <PageHeader
        title="Supply Forecast"
        subtitle="Expected use from the work on the calendar (doses due, drives, owner requests) or the usual monthly use, whichever is more."
      />
      {error ? (
        <ErrorBox error={error} />
      ) : (
        <>
          {toOrder.length > 0 && (
            <Card className="mb-4 border-amber-200 bg-amber-50">
              <div className="p-4">
                <p className="flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="h-4 w-4" /> Reorder for the next 90 days
                </p>
                <ul className="mt-1 list-disc pl-5 text-[14px] text-amber-900">
                  {toOrder.map((r) => (
                    <li key={r.id}>
                      {r.name}: about <b>{qty(r.reorder, r.unit)}</b>
                      {r.runsOutOn ? ` (stock runs out around ${fmtDate(r.runsOutOn)})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
          <Card>
            <DataTable
              rows={data}
              loading={isLoading}
              rowKey={(r) => r.id}
              onRowClick={(r) => setOpen(open === r.id ? null : r.id)}
              mobileTitle="name"
              empty="Add items in Inventory to see the forecast."
              columns={[
                {
                  key: 'name',
                  header: 'Item',
                  cell: (r) => (
                    <span>
                      <b className="font-medium">{r.name}</b>
                      {open === r.id && (
                        <ul className="mt-1 list-disc pl-4 text-[12.5px] text-slate-600">
                          {(r.sources.length ? r.sources : ['No work on the calendar uses it yet']).map(
                            (s) => (
                              <li key={s}>{s}</li>
                            ),
                          )}
                        </ul>
                      )}
                    </span>
                  ),
                },
                { key: 'onHand', header: 'On hand', cell: (r) => qty(r.onHand, r.unit) },
                { key: 'expected30', header: 'Next 30 days', cell: (r) => qty(r.expected30, r.unit) },
                { key: 'expected60', header: 'Next 60 days', cell: (r) => qty(r.expected60, r.unit) },
                { key: 'expected90', header: 'Next 90 days', cell: (r) => qty(r.expected90, r.unit) },
                {
                  key: 'runsOutOn',
                  header: 'Runs out',
                  cell: (r) =>
                    r.onHand <= 0 ? (
                      <Badge tone="red">Out now</Badge>
                    ) : r.runsOutOn ? (
                      fmtDate(r.runsOutOn)
                    ) : (
                      'Not within 90 days'
                    ),
                },
                {
                  key: 'reorder',
                  header: 'Reorder',
                  cell: (r) =>
                    r.reorder > 0 ? (
                      <b className="text-amber-800">{qty(r.reorder, r.unit)}</b>
                    ) : (
                      <span className="text-slate-400">None</span>
                    ),
                },
              ]}
              footerNote="Tap an item to see where the numbers come from."
            />
          </Card>
        </>
      )}
    </div>
  );
}

interface Manpower {
  staff: {
    id: number;
    name: string;
    role: string;
    title: string | null;
    services30: number;
    heads30: number;
    visits30: number;
  }[];
  perStaff: number;
  capacity: number;
  headsPerStaff: number;
  drives: {
    id: number;
    code: string;
    title: string;
    kindLabel: string;
    date: string;
    barangay: string;
    heads: number;
    staffNeeded: number;
    short: number;
  }[];
  calendar: {
    date: string;
    drives: string[];
    staffAtDrives: number;
    visits: number;
    freeSlots: number;
    status: 'OK' | 'BUSY' | 'OVER';
  }[];
}
const DAY_TONE: Record<Manpower['calendar'][number]['status'], Tone> = {
  OK: 'green',
  BUSY: 'amber',
  OVER: 'red',
};

/** Manpower (Logistics): field staff, the next two weeks' work against what they can do, staffing per drive. */
export function ManpowerPage() {
  const { data, isLoading, error } = useApi<Manpower>('/api/supplies/manpower');
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !data) return <Loading />;
  const weekday = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return (
    <div>
      <PageHeader
        title="Manpower"
        subtitle={`${data.staff.length} field staff · ${data.perStaff} farm visits each a day · about ${data.headsPerStaff} head per person at a drive (change these in Settings).`}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Next Two Weeks" />
          <ul className="divide-y divide-slate-100">
            {data.calendar.map((d) => (
              <li
                key={d.date}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[14px]"
              >
                <span className="w-32 font-medium">
                  {weekday(d.date)}, {fmtDate(d.date)}
                </span>
                <span className="flex-1 text-slate-600">
                  {d.drives.length ? `${d.drives.join(', ')} (${d.staffAtDrives} staff) · ` : ''}
                  {d.visits} farm visit{d.visits === 1 ? '' : 's'} · {d.freeSlots} free
                </span>
                <Badge tone={DAY_TONE[d.status]}>
                  {d.status === 'OK' ? 'OK' : d.status === 'BUSY' ? 'Busy' : 'Not enough staff'}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Upcoming Drives" />
            {data.drives.length ? (
              <ul className="divide-y divide-slate-100">
                {data.drives.map((x) => (
                  <li key={x.id} className="px-4 py-2.5 text-[14px]">
                    <Link className="link font-medium" to={`/vaccination-schedule?activity=${x.id}`}>
                      {x.code}: {x.title}
                    </Link>
                    <p className="text-slate-600">
                      {x.kindLabel} · {fmtDate(x.date)} ·{' '}
                      {x.barangay === 'ALL' ? 'all barangays' : x.barangay} · {x.heads} head signed up
                    </p>
                    <p className={cn('text-[13px]', x.short ? 'font-medium text-red-700' : 'text-slate-500')}>
                      Needs {x.staffNeeded} staff{x.short ? ` — ${x.short} more than the office has` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[14px] text-slate-500">No drive in the next two weeks.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Field Staff (Last 30 Days)" />
            <ul className="divide-y divide-slate-100">
              {data.staff.map((u) => (
                <li
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[14px]"
                >
                  <span className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-slate-400" />
                    <b className="font-medium">{u.name}</b>
                    <span className="text-slate-500">{u.title ?? u.role.toLowerCase()}</span>
                  </span>
                  <span className="text-slate-600">
                    {u.services30} services ({fmtNumber(u.heads30)} head) · {u.visits30} farm visits
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
