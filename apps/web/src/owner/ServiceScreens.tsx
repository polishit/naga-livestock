import { CalendarClock, CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useWatch } from 'react-hook-form';
import {
  OWNER_CAN_CHANGE,
  fmtDate,
  fmtFee,
  isoDate,
  serviceRequestSchema,
  type ServiceRequestStatus,
  OWNER_REQUEST_LABELS,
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
  offeringId?: number | null;
  note?: string | null;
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

/** What "Request Again" fills in from a declined or cancelled request. */
export interface RequestPrefill {
  farmId: number;
  offeringId: number | null;
  serviceType: string;
  species: string | null;
  note: string | null;
}

/** An upcoming free drive the owner could join instead of asking for a visit. */
export interface DriveInfo {
  id: number;
  kind?: string;
  title: string;
  species: string;
  barangay: string;
  date: string;
  time: string | null;
  venue: string | null;
  status: string;
}

export function ServiceRequestForm({
  farms,
  onDone,
  prefill,
  drives = [],
  onSeeDrives,
}: {
  farms: FarmInfo[];
  onDone: () => void;
  prefill?: RequestPrefill | null;
  drives?: DriveInfo[];
  /** Opens the Activities & Drives tab */
  onSeeDrives?: () => void;
}) {
  const offerings = useApi<OwnerOffering[]>('/api/my/offerings');
  const form = useZodForm(serviceRequestSchema, {
    farmId: prefill?.farmId ?? '',
    offeringId: prefill?.offeringId ?? '',
    serviceType: prefill?.serviceType ?? '',
    species: prefill?.species ?? '',
    // The office's earlier note is not copied; the owner's own note is.
    note: prefill?.note?.split('\n')[0] ?? '',
    preferredDate: '',
  } as any);
  const { busy, run } = useSubmit();
  const e = form.formState.errors;
  const farmId = Number(useWatch({ control: form.control, name: 'farmId' })) || 0;
  const offeringId = Number(useWatch({ control: form.control, name: 'offeringId' as any })) || 0;
  const preferred = useWatch({ control: form.control, name: 'preferredDate' }) as string;
  const pickedSpecies = (useWatch({ control: form.control, name: 'species' }) as string) ?? '';
  useEffect(() => {
    if (farms.length === 1 && !farmId) form.setValue('farmId', farms[0].id as any);
  }, [farms, farmId, form]);
  const farm = farms.find((f) => f.id === farmId);
  const offering = offerings.data?.find((o) => o.id === offeringId);
  const kinds = (farm?.livestock ?? [])
    .map((l) => l.species)
    .filter((sp) => !offering?.species.length || offering.species.includes(sp));
  const pick = (o: OwnerOffering | undefined) => {
    if (!o) {
      form.setValue('offeringId' as any, '' as any);
      form.setValue('serviceType', '' as any);
      return;
    }
    if (!o.isAvailable) return;
    form.setValue('offeringId' as any, o.id as any, { shouldDirty: true });
    form.setValue('serviceType', o.serviceType as any, { shouldValidate: true });
    form.clearErrors('offeringId' as any);
    const sp = form.getValues('species') as string;
    if (sp && o.species.length && !o.species.includes(sp)) form.setValue('species', '' as any);
  };
  return (
    <Panel tone="blue">
      <h2 className="text-[17px] font-semibold">{prefill ? 'Request Again' : 'Request a Service'}</h2>
      {prefill && (
        <p className="mt-1 text-[14px] text-slate-600">
          Your earlier request is filled in. Check it, choose a date and send it again.
        </p>
      )}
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
          <Select
            className={big}
            aria-label="Service"
            value={offeringId ? String(offeringId) : ''}
            onChange={(ev) => pick(offerings.data?.find((o) => String(o.id) === ev.target.value))}
            disabled={offerings.isLoading}
          >
            <option value="">{offerings.isLoading ? 'Loading services…' : 'Select the service…'}</option>
            {offerings.data?.map((o) => (
              <option key={o.id} value={o.id} disabled={!o.isAvailable}>
                {o.name} · {o.isAvailable ? fmtFee(o.fee) : 'Temporarily unavailable'}
              </option>
            ))}
          </Select>
          {(() => {
            // A drive for the same service coming to the owner's barangay: free, and no waiting.
            const type = offering?.serviceType;
            const sp = pickedSpecies;
            const drive =
              type &&
              drives.find(
                (d) =>
                  d.status === 'SCHEDULED' &&
                  d.kind === type &&
                  // The list already holds only drives for the owner's barangays.
                  (d.species === 'All' || !sp || d.species === sp),
              );
            return drive ? (
              <div
                role="note"
                className="mt-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-[15px] text-emerald-950"
              >
                <p className="font-semibold">
                  <CalendarClock className="mr-1 inline h-4 w-4" /> There is a drive for this: {drive.title}
                </p>
                <p className="mt-0.5">
                  {fmtDate(drive.date)}
                  {drive.time ? `, ${drive.time}` : ''}
                  {drive.venue ? ` at ${drive.venue}` : ''}. Sign up there instead of waiting for a visit.
                </p>
                {onSeeDrives && (
                  <Button type="button" variant="outline" className="mt-2" onClick={onSeeDrives}>
                    See the Drive and Sign Up
                  </Button>
                )}
              </div>
            ) : null;
          })()}
          {offering && (
            <div className="mt-2 rounded-xl border border-slate-200 bg-white p-3 text-[14px]">
              <p className="flex items-center justify-between gap-2">
                <b className="text-[15px]">{offering.name}</b>
                <Badge tone="green">Available</Badge>
              </p>
              <p className="text-slate-600">
                Fee: {fmtFee(offering.fee)}
                {offering.species.length ? ` · For ${offering.species.join(' and ')}` : ''}
              </p>
              {offering.requirements && (
                <p className="mt-1 text-slate-700">
                  <b className="font-medium">Please prepare:</b> {offering.requirements}
                </p>
              )}
            </div>
          )}
          {offerings.data?.some((o) => !o.isAvailable) && (
            <p className="mt-1.5 text-[13px] text-slate-500">
              Not available now:{' '}
              {offerings.data
                .filter((o) => !o.isAvailable)
                .map((o) => `${o.name} (${o.availabilityReason})`)
                .join('; ')}
            </p>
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
export function RequestCard({
  r,
  onRequestAgain,
}: {
  r: OwnerRequest;
  onRequestAgain?: (p: RequestPrefill) => void;
}) {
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
        <Badge tone={REQUEST_TONE[r.status] ?? 'slate'}>{OWNER_REQUEST_LABELS[r.status]}</Badge>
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

      {(r.status === 'DECLINED' || r.status === 'CANCELLED') && onRequestAgain && (
        <Button
          variant="outline"
          className={cn(big, 'mt-2 w-full')}
          onClick={() =>
            onRequestAgain({
              farmId: r.farmId,
              offeringId: r.offeringId ?? null,
              serviceType: r.serviceType,
              species: r.species,
              note: r.note ?? null,
            })
          }
        >
          <RotateCcw /> Request Again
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

/** Short steps at the top of Requests, so owners know what happens after they ask. */
export function RequestSteps() {
  const steps = [
    'Tap “Request a Service” and pick the service and your preferred date.',
    'The office approves it and tells you the visit date.',
    'Prepare what the service needs. You can ask for another date or cancel before the visit.',
    'On the day, tap “Confirm Service Received” after the team is done.',
  ];
  return (
    <Panel>
      <h2 className="mb-1.5 text-[16px] font-semibold">How to request a service</h2>
      <ol className="space-y-1 text-[14.5px] text-slate-700">
        {steps.map((x, i) => (
          <li key={i} className="flex gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-light text-[12px] font-semibold text-brand-dark">
              {i + 1}
            </span>
            {x}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
