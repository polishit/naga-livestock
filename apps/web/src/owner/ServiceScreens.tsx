import { CalendarClock, CheckCircle2, CircleOff, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useWatch } from 'react-hook-form';
import {
  OWNER_CAN_CHANGE,
  SERVICE_REQUEST_STATUS_LABELS,
  fmtDate,
  fmtFee,
  isoDate,
  serviceRequestSchema,
  type ServiceRequestStatus,
} from '@livestock/shared';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { err, useZodForm } from '@/components/forms';
import { SuggestedDates } from '@/components/SuggestedDates';
import { Badge, Button, Field, Input, Select, Textarea, type Tone } from '@/components/ui';
import { Panel, big, useSubmit } from './kit';

export interface OwnerOffering {
  id: number;
  name: string;
  serviceType: string;
  serviceTypeLabel: string;
  description: string | null;
  requirements: string | null;
  fee: number;
  feeLabel: string;
  species: string[];
  isAvailable: boolean;
  availabilityReason: string | null;
}

export interface OwnerRequest {
  id: number;
  code: string;
  farmId: number;
  farmName: string;
  serviceLabel: string;
  serviceType: string;
  species: string | null;
  status: ServiceRequestStatus;
  preferredDate: string | null;
  scheduledDate: string | null;
  scheduledTime: string | null;
  response: string | null;
  requirements: string | null;
  fee: number | null;
  ownerConfirmedAt: string | null;
  createdAt: string;
}

interface FarmInfo {
  id: number;
  name: string;
  livestock: { species: string; count: number }[];
}

export const REQUEST_TONE: Record<ServiceRequestStatus, Tone> = {
  REQUESTED: 'amber',
  APPROVED: 'violet',
  SCHEDULED: 'blue',
  ONGOING: 'orange',
  DONE: 'green',
  CANCELLED: 'slate',
  DECLINED: 'slate',
};

/** The services the office offers, as owners see them: Available or Temporarily Unavailable. */
export function ServicesOffered() {
  const { data } = useApi<OwnerOffering[]>('/api/my/offerings');
  if (!data?.length) return null;
  return (
    <Panel>
      <h2 className="mb-2 text-[16px] font-semibold">Services Offered</h2>
      <ul className="divide-y divide-slate-100">
        {data.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="block text-[15px] font-medium">{o.name}</span>
              <span className="block text-[13px] text-slate-500">
                {o.feeLabel}
                {o.species.length ? ` · ${o.species.join(', ')}` : ''}
              </span>
            </span>
            {o.isAvailable ? (
              <Badge tone="green">Available</Badge>
            ) : (
              <Badge tone="amber">Temporarily Unavailable</Badge>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Request a service from the catalog, with a preferred service date. */
export function ServiceRequestForm({ farms, onDone }: { farms: FarmInfo[]; onDone: () => void }) {
  const offerings = useApi<OwnerOffering[]>('/api/my/offerings');
  const form = useZodForm(serviceRequestSchema, {
    farmId: '',
    offeringId: '',
    serviceType: '',
    species: '',
    note: '',
    preferredDate: '',
  } as any);
  const { busy, run } = useSubmit();
  const e = form.formState.errors;
  const farmId = Number(useWatch({ control: form.control, name: 'farmId' })) || 0;
  const offeringId = Number(useWatch({ control: form.control, name: 'offeringId' as any })) || 0;
  const preferred = useWatch({ control: form.control, name: 'preferredDate' }) as string;
  useEffect(() => {
    if (farms.length === 1 && !farmId) form.setValue('farmId', farms[0].id as any);
  }, [farms, farmId, form]);
  const farm = farms.find((f) => f.id === farmId);
  const offering = offerings.data?.find((o) => o.id === offeringId);
  const kinds = (farm?.livestock ?? [])
    .map((l) => l.species)
    .filter((sp) => !offering?.species.length || offering.species.includes(sp));
  const pick = (o: OwnerOffering) => {
    if (!o.isAvailable) return;
    form.setValue('offeringId' as any, o.id as any, { shouldDirty: true });
    form.setValue('serviceType', o.serviceType as any, { shouldValidate: true });
    form.clearErrors('offeringId' as any);
    const sp = form.getValues('species') as string;
    if (sp && o.species.length && !o.species.includes(sp)) form.setValue('species', '' as any);
  };
  return (
    <Panel tone="blue">
      <h2 className="text-[17px] font-semibold">Request a Service</h2>
      <form
        noValidate
        className="mt-3 space-y-3"
        onSubmit={form.handleSubmit(async (v) => {
          if (!offeringId) {
            form.setError('offeringId' as any, { message: 'Select the service' });
            return;
          }
          if (
            await run(
              form,
              () => api.post('/api/my/service-requests', v),
              'Request sent. The office will tell you the date.',
            )
          )
            onDone();
        })}
      >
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
        <div>
          <p className="mb-1.5 text-[15px] font-medium text-slate-800">
            Service <span className="text-red-600">*</span>
          </p>
          {offerings.isLoading ? (
            <p className="text-[14px] text-slate-500">Loading services…</p>
          ) : (
            <div className="space-y-2" role="radiogroup" aria-label="Service">
              {offerings.data?.map((o) => {
                const on = o.id === offeringId;
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-disabled={!o.isAvailable}
                    onClick={() => pick(o)}
                    className={cn(
                      'w-full rounded-xl border p-3 text-left transition',
                      on ? 'border-brand-strong bg-white ring-2 ring-brand/30' : 'border-slate-200 bg-white',
                      !o.isAvailable && 'cursor-not-allowed opacity-60',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[15.5px] font-semibold">{o.name}</span>
                      {o.isAvailable ? (
                        <span className="text-[13px] font-medium text-slate-600">{fmtFee(o.fee)}</span>
                      ) : (
                        <Badge tone="amber">
                          <CircleOff className="h-3.5 w-3.5" /> Unavailable
                        </Badge>
                      )}
                    </span>
                    {!o.isAvailable ? (
                      <span className="mt-0.5 block text-[13.5px] text-amber-800">
                        {o.availabilityReason}
                      </span>
                    ) : (
                      <>
                        {o.species.length > 0 && (
                          <span className="block text-[13px] text-slate-500">
                            For {o.species.join(' and ')}
                          </span>
                        )}
                        {on && o.requirements && (
                          <span className="mt-1 block text-[14px] text-slate-700">
                            <b className="font-medium">Please prepare:</b> {o.requirements}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {(err(e, 'offeringId') || err(e, 'serviceType')) && (
            <p className="mt-1 text-[14px] text-red-600">{err(e, 'offeringId') ?? err(e, 'serviceType')}</p>
          )}
        </div>
        {farm && offering && (
          <Field label="Animals" error={err(e, 'species')}>
            <Select className={big} {...form.register('species')}>
              <option value="">{kinds.length ? 'All / not sure' : 'None of your animals'}</option>
              {kinds.map((sp) => (
                <option key={sp}>{sp}</option>
              ))}
            </Select>
          </Field>
        )}
        <div>
          <p className="mb-1.5 text-[15px] font-medium text-slate-800">Preferred Service Date</p>
          <SuggestedDates
            url={
              farmId && offering
                ? `/api/my/suggest-dates?farmId=${farmId}&serviceType=${offering.serviceType}`
                : null
            }
            value={preferred}
            onPick={(d) =>
              form.setValue('preferredDate', d as any, { shouldDirty: true, shouldValidate: true })
            }
            note="Tap a day the office has room. The office confirms the date."
          />
          <Field label="Or choose another date" error={err(e, 'preferredDate')} className="mt-2">
            <Input className={big} type="date" min={isoDate()} {...form.register('preferredDate')} />
          </Field>
        </div>
        <Field label="Note" error={err(e, 'note')}>
          <Textarea rows={2} {...form.register('note')} placeholder="e.g. 6 goats, one is limping" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className={big} onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} className={big}>
            Send Request
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** One request with what the owner can do: confirm, ask for another date, or cancel. */
export function RequestCard({ r }: { r: OwnerRequest }) {
  const { busy, run } = useSubmit();
  const [moving, setMoving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const canChange = OWNER_CAN_CHANGE.includes(r.status);
  const day = r.scheduledDate?.slice(0, 10);
  const canConfirm =
    !r.ownerConfirmedAt &&
    (r.status === 'ONGOING' ||
      r.status === 'DONE' ||
      (r.status === 'SCHEDULED' && !!day && day <= isoDate()));
  return (
    <Panel>
      <div className="flex items-center justify-between gap-2">
        <b className="text-[16px]">{r.serviceLabel}</b>
        <Badge tone={REQUEST_TONE[r.status] ?? 'slate'}>{SERVICE_REQUEST_STATUS_LABELS[r.status]}</Badge>
      </div>
      <p className="text-[14px] text-slate-600">
        {r.code} · {r.farmName}
        {r.species ? ` · ${r.species}` : ''} · asked {fmtDate(r.createdAt)}
      </p>
      {r.status === 'SCHEDULED' || r.status === 'ONGOING' ? (
        <p className="mt-1 flex items-center gap-1.5 text-[15px] font-medium text-sky-900">
          <CalendarClock className="h-4 w-4" />
          {fmtDate(r.scheduledDate!)}
          {r.scheduledTime ? `, ${r.scheduledTime}` : ''}
        </p>
      ) : (
        r.preferredDate &&
        canChange && (
          <p className="mt-1 text-[14px] text-slate-600">Your preferred date: {fmtDate(r.preferredDate)}</p>
        )
      )}
      {canChange && r.requirements && (
        <p className="mt-1 text-[14px] text-slate-700">
          <b className="font-medium">Please prepare:</b> {r.requirements}
        </p>
      )}
      {r.response && <p className="mt-1 text-[14px]">Office: {r.response}</p>}
      {r.ownerConfirmedAt && (
        <p className="mt-1 flex items-center gap-1.5 text-[14px] text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> You confirmed you received this service.
        </p>
      )}

      {canConfirm && (
        <Button
          className={cn(big, 'mt-2 w-full')}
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
      )}

      {canChange && !moving && !cancelling && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setMoving(true)}>
            <CalendarClock /> Another Date
          </Button>
          <Button variant="outline" className="text-red-700" onClick={() => setCancelling(true)}>
            <XCircle /> Cancel
          </Button>
        </div>
      )}

      {moving && (
        <div className="mt-3 space-y-2 rounded-xl border border-slate-200 p-3">
          <p className="text-[15px] font-medium">Ask for Another Date</p>
          <SuggestedDates
            url={`/api/my/suggest-dates?farmId=${r.farmId}&serviceType=${r.serviceType}`}
            value={date}
            onPick={setDate}
            note="Tap a day the office has room."
          />
          <Field label="New date *" error={problem ?? undefined}>
            <Input
              className={big}
              type="date"
              min={isoDate()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label="Reason">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. I will be away that day"
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => setMoving(false)}>
              Back
            </Button>
            <Button
              loading={busy}
              onClick={async () => {
                if (!date) return setProblem('Choose the new date');
                setProblem(null);
                if (
                  await run(
                    null,
                    () =>
                      api.post(`/api/my/service-requests/${r.id}/reschedule`, { preferredDate: date, note }),
                    'Sent. The office will confirm the new date.',
                  )
                )
                  setMoving(false);
              }}
            >
              Send
            </Button>
          </div>
        </div>
      )}

      {cancelling && (
        <div className="mt-3 space-y-2 rounded-xl border border-red-200 bg-red-50/40 p-3">
          <p className="text-[15px] font-medium">Cancel this request?</p>
          <Field label="Reason (optional)">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => setCancelling(false)}>
              Keep It
            </Button>
            <Button
              variant="destructive"
              loading={busy}
              onClick={() =>
                void run(
                  null,
                  () => api.post(`/api/my/service-requests/${r.id}/cancel`, { reason: note }),
                  'Request cancelled.',
                )
              }
            >
              Cancel Request
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
