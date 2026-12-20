import { ActivityResources } from '@/components/ActivityResources';
import { useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  CalendarPlus,
  Megaphone,
  MessageSquareText,
  Pencil,
  Phone,
  Plus,
  Send,
  Syringe,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ACTIVITY_STATUS_LABELS,
  ANNOUNCEMENT_AUDIENCE_LABELS,
  ANNOUNCEMENT_CATEGORY_LABELS,
  type AnnouncementCategory,
  BARANGAYS,
  SIGNUP_STATUS_LABELS,
  SPECIES,
  VACCINE_PRODUCTS,
  RADIUS_OPTIONS,
  activitySchema,
  CHIPPING_SPECIES,
  announcementSchema,
  fmtDate,
  fmtDateTime,
  formatDistance,
  isoDate,
  zoneCreateSchema,
  type ActivityStatus,
  type AnnouncementAudience,
  type SignupStatus,
  TIME_SLOTS,
  VENUES,
  ACTIVITY_KINDS,
  ACTIVITY_KIND_LABELS,
  type ActivityKind,
  type ServiceType,
  dayOffReason,
} from '@livestock/shared';
import { productsFor } from '@/dialogs/services';
import { ApiError, api, uploadFile } from '@/lib/api';
import { GeoPhotoField, GeoPhotoGallery, useGeoRule } from '@/components/GeoPhotoPicker';
import { FormSection, MultiSelect } from '@/components/FormLayout';
import { useAuth } from '@/lib/auth';
import { speciesOnFarm, useApi, useLookups, useResetOnOpen } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { BackButton } from '@/components/BackButton';
import { err, useZodForm } from '@/components/forms';
import { FormChoice, useStaffNames } from '@/components/ChoiceInput';
import { AnnouncementDetails, categoryLabel, type AnnouncementInfo } from '@/components/AnnouncementDetails';
import { ErrorBox, Loading, PageHeader } from '@/components/page';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Tabs,
  Textarea,
  type Tone,
} from '@/components/ui';
import { ScheduleCalendar, type CalendarItem } from '@/components/ScheduleCalendar';
import { PendingServices } from './ReviewPages';
import type { VaccinationRow } from './types';

/** Save through a form: field errors under their fields, anything else as a toast. */
function useFormSave(form: ReturnType<typeof useZodForm>) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (fn: () => Promise<unknown>, done: string | ((r: any) => string)) => {
    setBusy(true);
    try {
      const r = await fn();
      toast.success(typeof done === 'string' ? done : done(r));
      await qc.invalidateQueries();
      return true;
    } catch (x) {
      if (x instanceof ApiError && x.fieldErrors)
        for (const [f, m] of Object.entries(x.fieldErrors))
          form.setError(f, { type: 'server', message: m[0] });
      else toast.error(x instanceof Error ? x.message : 'Could not save. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, save };
}

/** A small "type the reason" dialog used for lifting, cancelling and withdrawing. */
function ReasonDialog({
  ask,
  onClose,
}: {
  ask: null | {
    title: string;
    body?: ReactNode;
    label: string;
    confirm: string;
    done: string;
    run: (reason: string) => Promise<unknown>;
  };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = ask?.title;
  useEffect(() => {
    if (key) {
      setReason('');
      setError(null);
    }
  }, [key]);
  return (
    <Dialog
      open={!!ask}
      onOpenChange={(o) => !o && onClose()}
      title={ask?.title ?? ''}
      size="sm"
      guardChanges={false}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              if (!reason.trim()) return setError('Give the reason');
              setBusy(true);
              try {
                await ask!.run(reason.trim());
                toast.success(ask!.done);
                await qc.invalidateQueries();
                onClose();
              } catch (x) {
                setError(x instanceof Error ? x.message : 'Could not save.');
              } finally {
                setBusy(false);
              }
            }}
          >
            {ask?.confirm}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[15px] text-slate-700">
        {ask?.body}
        <Field label={`${ask?.label} *`} error={error ?? undefined}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

/* =====================================================================================
 * Monitoring zones
 * ===================================================================================== */

export interface Zone {
  id: number;
  code: string;
  caseId: number | null;
  caseCode: string | null;
  disease: string;
  barangay: string;
  lat: number;
  lng: number;
  radiusM: number;
  status: 'ACTIVE' | 'LIFTED';
  guidance: string | null;
  createdBy: string | null;
  createdAt: string;
  liftedBy: string | null;
  liftedAt: string | null;
  liftReason: string | null;
  farms: number;
  notified: number;
  read: number;
  /** Follow-up of an active zone */
  progress?: {
    farms: number;
    toVisit: number;
    overdue: number;
    clear: number;
    sick: number;
    visitBy: string;
    liftDays: number;
    readyOn: string;
    ready: boolean;
    daysLeft: number;
  } | null;
  rows?: {
    farmId: number;
    code: string;
    name: string;
    barangay: string;
    distance: number;
    owner: string;
    contact: string | null;
    hasApp: boolean;
    notifiedAt: string | null;
    readAt: string | null;
  }[];
}

const DEFAULT_GUIDANCE =
  'Check your animals every day. Do not move, sell or slaughter animals from your farm without asking the City Veterinary Office. Do not let visitors near your pens.';

/**
 * Set a monitoring zone around a confirmed case, or change the radius / guidance of one. Used on
 * Disease Monitoring → Farms & Zones, where the farms inside the radius are listed.
 */
export function ZoneDialog({
  zone,
  caseId,
  caseLabel,
  radius,
  onClose,
}: {
  /** The zone to change; leave out to set a new one. */
  zone?: Zone | null;
  caseId?: number | null;
  caseLabel?: string;
  radius?: number;
  onClose: () => void;
}) {
  const settings = useApi<{ defaultRadiusMeters: number }>('/api/settings');
  const form = useZodForm(zoneCreateSchema, {});
  const { busy, save } = useFormSave(form);
  useResetOnOpen(true, form, {
    caseId: zone?.caseId ?? caseId ?? '',
    radiusM: zone?.radiusM ?? radius ?? settings.data?.defaultRadiusMeters ?? 1000,
    guidance: zone?.guidance ?? DEFAULT_GUIDANCE,
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={zone ? `Change ${zone.code}` : 'Set a Monitoring Zone'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button form="zone-form" type="submit" loading={busy}>
            {zone ? 'Save' : 'Set Zone and Alert Owners'}
          </Button>
        </>
      }
    >
      <form
        id="zone-form"
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          const ok = zone
            ? await save(
                () => api.patch(`/api/zones/${zone.id}`, { radiusM: v.radiusM, guidance: v.guidance }),
                (r) => `Saved.${r.newlyNotified ? ` ${r.newlyNotified} more owner(s) alerted.` : ''}`,
              )
            : await save(
                () => api.post<Zone & { sent: number }>('/api/zones', v),
                (r) => `${r.code} set. ${r.farms} farm(s) inside, ${r.sent} owner(s) alerted.`,
              );
          if (ok) onClose();
        })}
      >
        <p className="rounded-lg bg-paper px-3 py-2.5 text-[14px] text-slate-700">
          {zone ? (
            <>
              Around <b>{zone.caseCode}</b> ({zone.disease}, {zone.barangay}). A wider radius alerts the farms
              newly inside it; farms already alerted are not alerted again.
            </>
          ) : (
            <>
              Around <b>{caseLabel}</b>. Owners of the farms inside are alerted in the owner app, with the
              distance to their own farm. The reporting farm and owner are never named.
            </>
          )}
        </p>
        {err(e, 'caseId') && <p className="text-[14px] text-red-600">{err(e, 'caseId')}</p>}
        <Field label="Radius *" error={err(e, 'radiusM')}>
          <Select {...form.register('radiusM')}>
            {[
              ...new Set([
                ...RADIUS_OPTIONS,
                zone?.radiusM ?? radius ?? 1000,
                settings.data?.defaultRadiusMeters ?? 1000,
              ]),
            ]
              .sort((x, y) => x - y)
              .map((r) => (
                <option key={r} value={r}>
                  {formatDistance(r)}
                </option>
              ))}
          </Select>
        </Field>
        <Field
          label="Guidance for the Owners"
          error={err(e, 'guidance')}
          hint="Shown in the alert to every owner inside the zone."
        >
          <Textarea rows={4} {...form.register('guidance')} />
        </Field>
      </form>
    </Dialog>
  );
}

/** Lift a zone: the owners inside are told; the zone stays on record. */
export function LiftZoneDialog({ zone, onClose }: { zone: Zone | null; onClose: () => void }) {
  return (
    <ReasonDialog
      ask={
        zone && {
          title: `Lift ${zone.code}?`,
          body: <>The owners inside are told the monitoring area is lifted. The zone stays on record.</>,
          label: 'Reason',
          confirm: 'Lift the Zone',
          done: 'Zone lifted.',
          run: (reason) => api.post(`/api/zones/${zone.id}/lift`, { reason }),
        }
      }
      onClose={onClose}
    />
  );
}

/* =====================================================================================
 * Vaccination activities
 * ===================================================================================== */

interface Activity {
  id: number;
  code: string;
  kind: ActivityKind;
  kindLabel?: string;
  title: string;
  vaccine: string | null;
  species: string;
  barangay: string;
  date: string;
  time: string | null;
  venue: string | null;
  notes: string | null;
  status: ActivityStatus;
  cancelReason: string | null;
  createdBy: string | null;
  photoKeys?: string[] | null;
  signedUp: number;
  heads: number;
  attended: number;
  signups?: {
    id: number;
    species: string;
    heads: number;
    status: SignupStatus;
    farm?: { id: number; code: string; name: string; barangay: string };
    owner?: { id: number; fullName: string; contact: string | null };
  }[];
}
const ACT_TONE: Record<ActivityStatus, Tone> = {
  SCHEDULED: 'blue',
  ONGOING: 'amber',
  COMPLETED: 'green',
  CANCELLED: 'slate',
};

export function ActivitiesPage() {
  const { canEdit } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data, isLoading, error } = useApi<Activity[]>('/api/activities');
  const openId = Number(params.get('activity')) || null;
  const detail = useApi<Activity>(openId ? `/api/activities/${openId}` : null);
  // Calendar first; the list of vaccination activities is the second tab (an open activity shows there).
  const view = openId || params.get('view') === 'activities' ? 'activities' : 'calendar';
  const setView = (v: 'calendar' | 'activities') =>
    setParams(v === 'calendar' ? {} : { view: v }, { replace: true });
  const [dlg, setDlg] = useState<null | 'new' | Activity>(null);
  const [cancel, setCancel] = useState<Activity | null>(null);
  const [completing, setCompleting] = useState<Activity | null>(null);
  const [walkin, setWalkin] = useState<Activity | null>(null);
  const geo = useGeoRule();
  const [donePhotos, setDonePhotos] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState<string>();
  const [finishing, setFinishing] = useState(false);
  useEffect(() => {
    setDonePhotos([]);
    setPhotoError(undefined);
  }, [completing]);
  /** A new activity is checked on a summary (with who will be told) before it is scheduled. */
  const [review, setReview] = useState<null | Record<string, string>>(null);
  const audience = useApi<{ owners: number; withApp: number }>(
    review
      ? `/api/activities/audience?barangay=${encodeURIComponent(review.barangay)}&species=${encodeURIComponent(review.species)}`
      : null,
  );
  const form = useZodForm(activitySchema, {});
  const { busy, save } = useFormSave(form);
  const editing = dlg && dlg !== 'new' ? dlg : null;
  useResetOnOpen(!!dlg, form, {
    kind: editing?.kind ?? 'VACCINATION',
    title: editing?.title ?? '',
    vaccine: editing?.vaccine ?? '',
    species: editing?.species ?? '',
    barangay: editing?.barangay ?? '',
    date: editing?.date ?? '',
    time: editing?.time ?? '',
    venue: editing?.venue ?? '',
    notes: editing?.notes ?? '',
  });
  const e = form.formState.errors;
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const a = detail.data;
  const setStatus = async (x: Activity, status: ActivityStatus, files: File[] = []) => {
    try {
      const photoKeys = await Promise.all(files.map((f) => uploadFile(f, f.name, 'activities')));
      await api.post(`/api/activities/${x.id}/status`, { status, photoKeys });
      toast.success(`${x.code} is now ${ACTIVITY_STATUS_LABELS[status].toLowerCase()}.`);
      await qc.invalidateQueries();
    } catch (y) {
      toast.error(y instanceof Error ? y.message : 'Could not save.');
    }
  };
  const mark = async (id: number, status: SignupStatus) => {
    try {
      await api.post(`/api/activities/signups/${id}/status`, { status });
      toast.success(
        status === 'ATTENDED'
          ? a?.kind === 'CHIPPING'
            ? 'Attendance saved. Put on the chips with Scan & Serve or on each animal’s page.'
            : 'Attendance saved. The service is on the farm record.'
          : 'Saved.',
      );
      await qc.invalidateQueries();
    } catch (y) {
      toast.error(y instanceof Error ? y.message : 'Could not save.');
    }
  };
  return (
    <div>
      <PageHeader
        title="Service Schedule"
        subtitle="Owner requests, vaccination activities and the doses due, in one calendar. Owners are told in the owner app and can sign up their animals."
        actions={
          canEdit && (
            <Button onClick={() => setDlg('new')}>
              <CalendarPlus /> Schedule an Activity
            </Button>
          )
        }
      />
      {canEdit && <PendingServices />}
      <Tabs
        className="mb-4"
        value={view}
        onChange={setView}
        tabs={[
          { id: 'calendar', label: 'Calendar' },
          { id: 'activities', label: `Activities & Drives (${data.length})` },
        ]}
      />
      {view === 'calendar' && (
        <ScheduleCard
          activities={data}
          onOpenActivity={(id) => setParams({ activity: String(id) }, { replace: true })}
        />
      )}
      {view === 'activities' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] lg:items-start">
          <Card className={cn(openId && 'hidden lg:block')}>
            {data.length === 0 && <EmptyState>No vaccination activity has been scheduled.</EmptyState>}
            {data.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => setParams({ activity: String(x.id) }, { replace: true })}
                className={`block w-full border-b border-slate-100 p-4 text-left last:border-0 hover:bg-paper ${openId === x.id ? 'bg-brand-light' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-[15px]">{x.title}</b>
                  <Badge tone={ACT_TONE[x.status]}>{ACTIVITY_STATUS_LABELS[x.status]}</Badge>
                </div>
                <p className="text-[14px] text-slate-600">
                  {x.kindLabel ? `${x.kindLabel} · ` : ''}
                  {fmtDate(x.date)}
                  {x.time ? ` · ${x.time}` : ''} · {x.barangay === 'ALL' ? 'All barangays' : x.barangay} ·{' '}
                  {x.species === 'All' ? 'all livestock' : x.species}
                </p>
                <p className="text-[13px] text-slate-500">
                  {x.code} · {x.signedUp} sign-up{x.signedUp === 1 ? '' : 's'} ({x.heads} head) · {x.attended}{' '}
                  attended
                </p>
              </button>
            ))}
          </Card>
          {!openId ? (
            <Card className="hidden lg:block">
              <EmptyState>Select an activity to see who signed up.</EmptyState>
            </Card>
          ) : !a ? (
            <Card>
              <Loading />
            </Card>
          ) : (
            <Card>
              <div className="border-b border-slate-100 p-4">
                <div className="flex items-start gap-2">
                  <BackButton
                    onClick={() => setParams({}, { replace: true })}
                    label="Back to the Activities"
                    className="-ml-2 -mt-1"
                  />
                  <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[18px] font-semibold">
                      {a.code}: {a.title}
                    </h2>
                    <Badge tone={ACT_TONE[a.status]}>{ACTIVITY_STATUS_LABELS[a.status]}</Badge>
                  </div>
                </div>
                <p className="mt-1 text-[14px] text-slate-600">
                  {fmtDate(a.date)}
                  {a.time ? ` · ${a.time}` : ''}
                  {a.venue ? ` · ${a.venue}` : ''} · {a.barangay === 'ALL' ? 'All barangays' : a.barangay} ·{' '}
                  {a.species === 'All' ? 'all livestock' : a.species}
                  {a.vaccine ? ` · ${a.vaccine}` : ''}
                </p>
                {a.notes && <p className="mt-1 whitespace-pre-line text-[14px]">{a.notes}</p>}
                {a.status === 'CANCELLED' && (
                  <p className="mt-1 text-[14px] text-slate-600">Cancelled: {a.cancelReason}</p>
                )}
                {!!a.photoKeys?.length && (
                  <div className="mt-3">
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">
                      Geotag Photos
                    </p>
                    <GeoPhotoGallery keys={a.photoKeys} />
                  </div>
                )}
                {canEdit && !['COMPLETED', 'CANCELLED'].includes(a.status) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setDlg(a)}>
                      <Pencil /> Edit or Reschedule
                    </Button>
                    {a.status === 'SCHEDULED' && a.date <= isoDate() && (
                      <Button size="sm" variant="outline" onClick={() => setStatus(a, 'ONGOING')}>
                        Start (Ongoing)
                      </Button>
                    )}
                    {a.date <= isoDate() && (
                      <Button size="sm" variant="outline" onClick={() => setCompleting(a)}>
                        Mark Completed
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setCancel(a)}>
                      Cancel Activity
                    </Button>
                  </div>
                )}
              </div>
              <ActivityResources activityId={a.id} canEdit={canEdit} />
              {canEdit && a.status !== 'CANCELLED' && a.status !== 'COMPLETED' && a.date <= isoDate() && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
                  <span className="text-[14px] text-slate-600">
                    Owners who came without signing up in the app go on the list too.
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setWalkin(a)}>
                    <UserPlus className="h-4 w-4" /> Add Walk-in
                  </Button>
                </div>
              )}
              {(a.signups ?? []).length === 0 && <EmptyState>No owner has signed up yet.</EmptyState>}
              {(a.signups ?? []).length > 0 &&
                (() => {
                  const on = (a.signups ?? []).filter((s) => s.status !== 'CANCELLED');
                  const off = (a.signups ?? []).filter((s) => s.status === 'CANCELLED');
                  return (
                    <p className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-paper px-4 py-2 text-[14px] text-slate-700">
                      <span>
                        <b>{on.length}</b> signed up · <b>{on.reduce((x, s) => x + s.heads, 0)}</b> heads
                        expected
                      </span>
                      {off.length > 0 && (
                        <Badge tone="amber">
                          {off.length} sign-up{off.length === 1 ? '' : 's'} cancelled by the owner
                        </Badge>
                      )}
                    </p>
                  );
                })()}
              {[...(a.signups ?? [])]
                .sort((x, y) => Number(x.status === 'CANCELLED') - Number(y.status === 'CANCELLED'))
                .map((s) => (
                  <div
                    key={s.id}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 last:border-0',
                      s.status === 'CANCELLED' && 'text-slate-400 line-through decoration-slate-300',
                    )}
                  >
                    <div>
                      <b>
                        {s.heads} {s.species}
                      </b>{' '}
                      ·{' '}
                      {s.farm && (
                        <Link className="underline" to={`/farms/${s.farm.id}`}>
                          {s.farm.name}
                        </Link>
                      )}
                      <div className="text-[14px] text-slate-600">
                        {s.owner?.fullName}
                        {s.owner?.contact ? ` (${s.owner.contact})` : ''} · {s.farm?.barangay}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={s.status === 'ATTENDED' ? 'green' : s.status === 'SIGNED_UP' ? 'blue' : 'slate'}
                      >
                        {SIGNUP_STATUS_LABELS[s.status]}
                      </Badge>
                      {canEdit &&
                        s.status === 'SIGNED_UP' &&
                        a.status !== 'CANCELLED' &&
                        a.date <= isoDate() && (
                          <>
                            <Button size="xs" onClick={() => mark(s.id, 'ATTENDED')}>
                              Attended
                            </Button>
                            <Button size="xs" variant="outline" onClick={() => mark(s.id, 'NO_SHOW')}>
                              Did Not Attend
                            </Button>
                          </>
                        )}
                    </div>
                  </div>
                ))}
            </Card>
          )}
        </div>
      )}

      <Dialog
        open={!!dlg}
        onOpenChange={(o) => !o && (setDlg(null), setReview(null))}
        title={editing ? `Edit ${editing.code}` : review ? 'Review and Confirm' : 'Schedule an Activity'}
        footer={
          review ? (
            <>
              <Button variant="outline" onClick={() => setReview(null)}>
                Previous
              </Button>
              <Button
                loading={busy}
                onClick={async () => {
                  const ok = await save(
                    () => api.post('/api/activities', review),
                    (r) => `Scheduled.${r.notified ? ` ${r.notified} owner(s) told.` : ''}`,
                  );
                  if (ok) {
                    setReview(null);
                    setDlg(null);
                  } else setReview(null);
                }}
              >
                Confirm and Notify Owners
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setDlg(null)}>
                Cancel
              </Button>
              <Button form="activity-form" type="submit" loading={busy}>
                {editing ? 'Save Changes' : 'Next: Review'}
              </Button>
            </>
          )
        }
      >
        {review && (
          <div className="space-y-4 text-[15px] text-slate-700">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
              {(
                [
                  ['Activity', review.title],
                  ['Vaccine', review.vaccine],
                  ['Livestock', review.species === 'All' ? 'All livestock' : review.species],
                  ['Barangay', review.barangay === 'ALL' ? 'All barangays' : review.barangay],
                  ['Date', review.date ? fmtDate(review.date) : ''],
                  ['Time', review.time],
                  ['Venue', review.venue],
                ] as [string, string | undefined][]
              )
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[13px] text-slate-500">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
            </dl>
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
              <div className="font-semibold text-sky-900">Who Will Be Told</div>
              {audience.data ? (
                <p className="mt-1">
                  {audience.data.owners} verified owner(s) with{' '}
                  {review.species === 'All' ? 'livestock' : review.species} in{' '}
                  {review.barangay === 'ALL' ? 'the city' : `Barangay ${review.barangay}`}.{' '}
                  <b>{audience.data.withApp}</b> use the owner app and get a notification; tell the others by
                  barangay announcement or phone.
                </p>
              ) : (
                <p className="mt-1">Counting…</p>
              )}
            </div>
            <div>
              <div className="mb-1 font-semibold text-slate-900">The Owners Will Receive</div>
              <div className="rounded-xl border border-slate-200 bg-paper p-3">
                <div className="font-semibold text-slate-900">
                  {review.title}: {review.date ? fmtDate(review.date) : ''}
                </div>
                <p className="mt-1 whitespace-pre-line text-[14px]">
                  The City Veterinary Office scheduled {review.title}
                  {review.vaccine ? ` (${review.vaccine})` : ''} for{' '}
                  {review.species === 'All' ? 'livestock' : review.species} on{' '}
                  {review.date ? fmtDate(review.date) : ''}
                  {review.time ? `, ${review.time}` : ''}
                  {review.venue ? ` at ${review.venue}` : ''}. Open Vaccination to sign up your animals.
                  {review.notes ? `\n\n${review.notes}` : ''}
                </p>
              </div>
            </div>
          </div>
        )}
        <form
          id="activity-form"
          noValidate
          className={cn('space-y-4', review && 'hidden')}
          onSubmit={form.handleSubmit(async (v) => {
            if (!editing) {
              if ((v.date as string) < isoDate()) {
                form.setError('date', { type: 'server', message: 'Choose today or a later date' });
                return;
              }
              setReview(v as Record<string, string>);
              return;
            }
            const ok = await save(
              () => api.patch(`/api/activities/${editing.id}`, v),
              (r) => `Saved.${r.notified ? ` ${r.notified} owner(s) told.` : ''}`,
            );
            if (ok) setDlg(null);
          })}
        >
          <FormSection icon={Syringe} title="Activity">
            <Field label="Type of Activity *" error={err(e, 'kind')}>
              <Select {...form.register('kind')}>
                {ACTIVITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ACTIVITY_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Title *" error={err(e, 'title')}>
              <Input
                {...form.register('title')}
                placeholder={
                  form.watch('kind') === 'CHIPPING' ? 'RFID chipping of cattle' : 'Hog cholera vaccination'
                }
              />
            </Field>
            {form.watch('kind') !== 'CHIPPING' && (
              <Field
                label={
                  form.watch('kind') === 'DEWORMING'
                    ? 'Dewormer'
                    : form.watch('kind') === 'OTHER'
                      ? 'Product'
                      : 'Vaccine'
                }
                error={err(e, 'vaccine')}
              >
                <FormChoice
                  form={form}
                  name="vaccine"
                  options={
                    form.watch('kind') === 'VACCINATION'
                      ? VACCINE_PRODUCTS
                      : productsFor((form.watch('kind') ?? 'OTHER') as ServiceType)
                  }
                />
              </Field>
            )}
            <Field label="For Which Livestock *" error={err(e, 'species')}>
              <Select {...form.register('species')}>
                <option value="">Select…</option>
                {form.watch('kind') !== 'CHIPPING' && <option value="All">All livestock</option>}
                {(form.watch('kind') === 'CHIPPING' ? CHIPPING_SPECIES : SPECIES).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
          </FormSection>
          <FormSection icon={CalendarDays} title="Where and When">
            <Field label="Barangay *" error={err(e, 'barangay')}>
              <Select {...form.register('barangay')}>
                <option value="">Select…</option>
                <option value="ALL">All barangays</option>
                {BARANGAYS.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </Select>
            </Field>
            <Field label="Date *" error={err(e, 'date')}>
              <Input type="date" min={isoDate()} {...form.register('date')} />
              {dayOffReason(String(form.watch('date') ?? '')) && (
                <p className="mt-1 text-[13.5px] text-amber-700">
                  That day is {dayOffReason(String(form.watch('date')))}. You can still use it.
                </p>
              )}
            </Field>
            <Field label="Time" error={err(e, 'time')}>
              <FormChoice form={form} name="time" options={TIME_SLOTS} />
            </Field>
            <Field label="Venue" error={err(e, 'venue')}>
              <FormChoice form={form} name="venue" options={VENUES} />
            </Field>
            {editing && (
              <p className="rounded-lg bg-paper px-3 py-2.5 text-[13px] text-slate-600 sm:col-span-2">
                If you change the date, time or venue, the owners are told about the new schedule.
              </p>
            )}
          </FormSection>
          <FormSection icon={MessageSquareText} title="Notes for the Owners" cols={1}>
            <Field label="Notes for the Owners" error={err(e, 'notes')}>
              <Textarea
                rows={3}
                {...form.register('notes')}
                placeholder="What to bring, how to prepare the animals…"
              />
            </Field>
          </FormSection>
        </form>
      </Dialog>
      <ReasonDialog
        ask={
          cancel && {
            title: `Cancel ${cancel.title}?`,
            body: <>The owners are told it is cancelled. The activity stays on record.</>,
            label: 'Reason',
            confirm: 'Cancel the Activity',
            done: 'Activity cancelled. The owners were told.',
            run: (reason) => api.post(`/api/activities/${cancel.id}/status`, { status: 'CANCELLED', reason }),
          }
        }
        onClose={() => setCancel(null)}
      />
      <WalkinDialog activity={walkin} onClose={() => setWalkin(null)} />
      <Dialog
        open={!!completing}
        onOpenChange={(o) => !o && setCompleting(null)}
        title={completing ? `Mark ${completing.code} Completed` : ''}
        size="sm"
        guardChanges={false}
        footer={
          <>
            <Button variant="outline" onClick={() => setCompleting(null)}>
              Cancel
            </Button>
            <Button
              loading={finishing}
              onClick={async () => {
                const x = completing!;
                if (geo.required && !donePhotos.length) {
                  setPhotoError('Take a geotag photo of the activity to mark it completed.');
                  return;
                }
                setFinishing(true);
                await setStatus(x, 'COMPLETED', donePhotos);
                setFinishing(false);
                setCompleting(null);
              }}
            >
              Confirm: Completed
            </Button>
          </>
        }
      >
        {completing && (
          <div className="space-y-2 text-[15px] text-slate-700">
            <p>
              <b>{completing.attended}</b> of <b>{completing.signedUp}</b> sign-up(s) are marked attended.
            </p>
            {completing.signedUp > completing.attended && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                Mark the remaining sign-ups as attended or not attended first, so the farm records are right.
              </p>
            )}
            <p>A completed activity can no longer be edited.</p>
            <GeoPhotoField
              className="pt-2"
              label="Geotag Photos of the Activity"
              narrow
              files={donePhotos}
              onFilesChange={(f) => {
                setDonePhotos(f);
                setPhotoError(undefined);
              }}
              required={geo.required}
              warnMeters={geo.warnMeters}
              title={`${completing.title} · ${completing.venue ?? completing.barangay}`}
              error={photoError}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}

/* =====================================================================================
 * Announcements
 * ===================================================================================== */

interface Announcement extends AnnouncementInfo {
  id: number;
  code: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  barangay: string | null;
  zoneId: number | null;
  status: 'PUBLISHED' | 'WITHDRAWN';
  recipients: number;
  read: number;
  publishedBy: string | null;
  publishedAt: string;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
  withdrawReason: string | null;
}

export function AnnouncementsPage() {
  const { isReviewer } = useAuth();
  const { data, isLoading, error } = useApi<Announcement[]>('/api/announcements');
  const zones = useApi<Zone[]>('/api/zones');
  const [open, setOpen] = useState(false);
  const [withdraw, setWithdraw] = useState<Announcement | null>(null);
  const form = useZodForm(announcementSchema, {});
  const { busy, save } = useFormSave(form);
  useResetOnOpen(open, form, {
    title: '',
    category: 'GENERAL',
    body: '',
    eventDate: '',
    eventTime: '',
    venue: '',
    species: [],
    requirements: '',
    contactPerson: '',
    contactNumber: '',
    validUntil: '',
    audience: 'ALL',
    barangay: '',
    zoneId: '',
  });
  const e = form.formState.errors;
  const audience = form.watch('audience') as AnnouncementAudience;
  const category = form.watch('category') as AnnouncementCategory;
  const picked = (form.watch('species') as string[] | undefined) ?? [];
  const staff = useStaffNames();
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const active = (zones.data ?? []).filter((z) => z.status === 'ACTIVE');
  const who = (a: Announcement) =>
    a.audience === 'ALL'
      ? 'All livestock owners'
      : a.audience === 'BARANGAY'
        ? `Barangay ${a.barangay}`
        : `Farms inside ${zones.data?.find((z) => z.id === a.zoneId)?.code ?? 'a monitoring zone'}`;
  return (
    <div>
      <PageHeader
        title="Announcements"
        subtitle="Advisories for livestock owners, sent to their owner app. A wrong announcement is withdrawn (kept on record), never deleted."
        actions={
          isReviewer && (
            <Button onClick={() => setOpen(true)}>
              <Megaphone /> New Announcement
            </Button>
          )
        }
      />
      <Card>
        {data.length === 0 && <EmptyState>No announcement has been published.</EmptyState>}
        {data.map((a) => (
          <div key={a.id} className="border-b border-slate-100 p-4 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b className={`text-[16px] ${a.status === 'WITHDRAWN' ? 'text-slate-400 line-through' : ''}`}>
                {a.code} · {a.title}
              </b>
              <div className="flex gap-1.5">
                <Badge tone="blue">{categoryLabel(a.category)}</Badge>
                <Badge tone={a.status === 'PUBLISHED' ? 'green' : 'slate'}>
                  {a.status === 'PUBLISHED' ? 'Published' : 'Withdrawn'}
                </Badge>
              </div>
            </div>
            <p className="text-[14px] text-slate-600">
              To: {who(a)} · {fmtDateTime(a.publishedAt)} by {a.publishedBy} · sent to {a.recipients} owner
              {a.recipients === 1 ? '' : 's'}, read by {a.read}
            </p>
            <p className="mt-2 whitespace-pre-line text-[15px]">{a.body}</p>
            <AnnouncementDetails a={a} />
            {a.status === 'WITHDRAWN' && (
              <p className="mt-2 text-[14px] text-slate-600">
                Withdrawn {fmtDateTime(a.withdrawnAt!)} by {a.withdrawnBy}: {a.withdrawReason}
              </p>
            )}
            {isReviewer && a.status === 'PUBLISHED' && (
              <Button size="sm" variant="outline" className="mt-3" onClick={() => setWithdraw(a)}>
                Withdraw
              </Button>
            )}
          </div>
        ))}
      </Card>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="New Announcement"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button form="announcement-form" type="submit" loading={busy}>
              Publish
            </Button>
          </>
        }
      >
        <form
          id="announcement-form"
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (v) => {
            if (
              await save(
                () => api.post<Announcement>('/api/announcements', v),
                (r) => `${r.code} published to ${r.recipients} owner(s).`,
              )
            )
              setOpen(false);
          })}
        >
          <FormSection icon={Megaphone} title="Announcement">
            <Field label="Title *" error={err(e, 'title')}>
              <Input {...form.register('title')} />
            </Field>
            <Field label="Type *" error={err(e, 'category')}>
              <Select {...form.register('category')}>
                {(Object.keys(ANNOUNCEMENT_CATEGORY_LABELS) as AnnouncementCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {ANNOUNCEMENT_CATEGORY_LABELS[k]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Announcement *" error={err(e, 'body')} className="sm:col-span-2">
              <Textarea rows={5} {...form.register('body')} />
            </Field>
            <Field
              label="For These Animals"
              hint="Leave empty if it is for every owner."
              className="sm:col-span-2"
            >
              <MultiSelect
                label="For these animals"
                placeholder="All livestock"
                options={[...SPECIES, ...picked.filter((x) => !(SPECIES as readonly string[]).includes(x))]}
                value={picked}
                onChange={(v) => form.setValue('species', v as any, { shouldDirty: true })}
                columns={2}
              />
              <AddAnimalField
                onAdd={(x) => {
                  if (!picked.some((p) => p.toLowerCase() === x.toLowerCase()))
                    form.setValue('species', [...picked, x] as any, { shouldDirty: true });
                }}
              />
            </Field>
          </FormSection>
          <FormSection
            icon={CalendarDays}
            title="Schedule and Place"
            description={
              category === 'GENERAL' || category === 'DISEASE_ADVISORY'
                ? 'If there is an activity or meeting.'
                : undefined
            }
          >
            <Field label="Date of Activity" error={err(e, 'eventDate')}>
              <Input type="date" {...form.register('eventDate')} />
            </Field>
            <Field label="Time" error={err(e, 'eventTime')}>
              <FormChoice form={form} name="eventTime" options={TIME_SLOTS} />
            </Field>
            <Field label="Venue" error={err(e, 'venue')} className="sm:col-span-2">
              <FormChoice form={form} name="venue" options={VENUES} />
            </Field>
            <Field
              label="What to Bring / Requirements"
              error={err(e, 'requirements')}
              className="sm:col-span-2"
            >
              <Textarea
                rows={2}
                placeholder="e.g. Bring your owner ID; animals must be tied or caged"
                {...form.register('requirements')}
              />
            </Field>
          </FormSection>
          <FormSection icon={Phone} title="Contact">
            <Field label="Contact Person" error={err(e, 'contactPerson')}>
              <FormChoice form={form} name="contactPerson" options={staff} />
            </Field>
            <Field label="Contact Number" error={err(e, 'contactNumber')}>
              <Input inputMode="tel" placeholder="09XX-XXX-XXXX" {...form.register('contactNumber')} />
            </Field>
          </FormSection>
          <FormSection icon={Send} title="Who Receives It">
            <Field label="Send To *" error={err(e, 'audience')}>
              <Select {...form.register('audience')}>
                {(Object.keys(ANNOUNCEMENT_AUDIENCE_LABELS) as AnnouncementAudience[]).map((k) => (
                  <option key={k} value={k}>
                    {ANNOUNCEMENT_AUDIENCE_LABELS[k]}
                  </option>
                ))}
              </Select>
            </Field>
            {audience === 'BARANGAY' && (
              <Field label="Barangay *" error={err(e, 'barangay')}>
                <Select {...form.register('barangay')}>
                  <option value="">Select…</option>
                  {BARANGAYS.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </Select>
              </Field>
            )}
            {audience === 'ZONE' && (
              <Field
                label="Monitoring Zone *"
                error={err(e, 'zoneId')}
                hint={active.length ? undefined : 'There is no active monitoring zone.'}
              >
                <Select {...form.register('zoneId')}>
                  <option value="">Select…</option>
                  {active.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.code} · {z.disease} · {z.barangay} · {formatDistance(z.radiusM)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field
              label="Show Until"
              error={err(e, 'validUntil')}
              hint="Owners stop seeing it after this day. Leave blank to keep it showing."
            >
              <Input type="date" {...form.register('validUntil')} />
            </Field>
          </FormSection>
          <p className="rounded-lg bg-paper px-3 py-2.5 text-[13px] text-slate-600">
            A published announcement cannot be edited. To correct one, withdraw it and publish a new one.
          </p>
        </form>
      </Dialog>
      <ReasonDialog
        ask={
          withdraw && {
            title: `Withdraw ${withdraw.code}?`,
            body: <>Owners no longer see it in their app. It stays on record as withdrawn.</>,
            label: 'Reason',
            confirm: 'Withdraw',
            done: 'Announcement withdrawn.',
            run: (reason) => api.post(`/api/announcements/${withdraw.id}/withdraw`, { reason }),
          }
        }
        onClose={() => setWithdraw(null)}
      />
    </div>
  );
}

/* ---------------- Vaccination Schedule: one calendar ---------------- */

const DUE_TONE: Record<string, CalendarItem['tone']> = {
  DEWORMING: 'blue',
  VACCINATION: 'amber',
  CHECKUP: 'green',
};

/**
 * Everything planned, on one month calendar: vaccination activities (green), services scheduled for
 * owners who asked in the owner app (violet), and the next doses due from the Activity Log (blue,
 * amber; red when overdue). Select a day to see the list with a button to open each one.
 */
function ScheduleCard({
  activities,
  onOpenActivity,
}: {
  activities: Activity[];
  onOpenActivity: (id: number) => void;
}) {
  const navigate = useNavigate();
  const due = useApi<{ rows: (VaccinationRow & { overdue?: boolean })[] }>(
    '/api/vaccinations/upcoming?days=183',
  );
  const requests = useApi<
    {
      id: number;
      code: string;
      serviceLabel: string;
      species: string | null;
      status: string;
      scheduledDate: string | null;
      farm?: { id: number; name: string; barangay: string } | null;
      owner?: { fullName: string } | null;
    }[]
  >('/api/review/service-requests?all=1');
  const items: CalendarItem[] = [
    ...activities
      .filter((a) => a.status !== 'CANCELLED')
      .map((a) => ({
        id: `a${a.id}`,
        date: a.date.slice(0, 10),
        label: `${a.title}`,
        tone: 'green' as const,
        detail: (
          <>
            <b className="font-medium text-slate-800">Vaccination activity {a.code}</b> ·{' '}
            {a.barangay === 'ALL' ? 'All barangays' : a.barangay}
            {a.time ? ` · ${a.time}` : ''}
            {a.venue ? ` · ${a.venue}` : ''} · {a.signedUp} sign-up{a.signedUp === 1 ? '' : 's'} ({a.heads}{' '}
            head)
          </>
        ),
        action: (
          <Button size="xs" variant="outline" onClick={() => onOpenActivity(a.id)}>
            Open
          </Button>
        ),
      })),
    ...(requests.data ?? [])
      .filter((r) => (r.status === 'SCHEDULED' || r.status === 'ONGOING') && r.scheduledDate)
      .map((r) => ({
        id: `r${r.id}`,
        date: r.scheduledDate!.slice(0, 10),
        label: `${r.serviceLabel}${r.species ? ` · ${r.species}` : ''}`,
        tone: 'violet' as const,
        detail: (
          <>
            <b className="font-medium text-slate-800">{r.farm?.name}</b> · {r.farm?.barangay} · requested by{' '}
            {r.owner?.fullName} ({r.code})
          </>
        ),
        action: (
          <Button size="xs" variant="outline" onClick={() => navigate(`?pending=${r.id}`)}>
            Open
          </Button>
        ),
      })),
    ...(due.data?.rows ?? [])
      .filter((r) => r.nextDate)
      .map((r) => ({
        id: `d${r.id}`,
        date: r.nextDate!,
        label: `${r.serviceLabel} · ${r.species}`,
        tone: r.overdue ? ('red' as const) : (DUE_TONE[r.serviceType] ?? 'slate'),
        detail: (
          <>
            <b className="font-medium text-slate-800">{r.farmName}</b> · {r.barangay} · {r.targetLabel}
            {r.vaccine ? ` · ${r.vaccine}` : ''} · last given {fmtDate(r.date)}
            {r.overdue && (
              <span className="ml-1.5">
                <Badge tone="red">Overdue</Badge>
              </span>
            )}
          </>
        ),
        action: (
          <Button size="xs" variant="outline" onClick={() => navigate(`/farms/${r.farmId}`)}>
            Open Farm
          </Button>
        ),
      })),
  ];
  const legend: [string, string][] = [
    ['bg-brand-soft', 'Vaccination activity'],
    ['bg-violet-200', 'Owner request (scheduled)'],
    ['bg-amber-200', 'Vaccination due'],
    ['bg-sky-200', 'Deworming due'],
    ['bg-red-200', 'Overdue'],
  ];
  return (
    <Card>
      {!due.data ? (
        <Loading />
      ) : (
        <ScheduleCalendar
          items={items}
          empty="Nothing scheduled. Schedule an activity, or enter a next date when recording a service."
        />
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 px-4 py-2.5 text-[13px] text-slate-600">
        {legend.map(([c, l]) => (
          <span key={l} className="inline-flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${c}`} /> {l}
          </span>
        ))}
      </div>
    </Card>
  );
}

/** Type another kind of animal (e.g. Horse, Dog) to add it to the list. */
function AddAnimalField({ onAdd }: { onAdd: (name: string) => void }) {
  const [v, setV] = useState('');
  const add = () => {
    const x = v.trim().replace(/\s+/g, ' ');
    if (!x) return;
    onAdd(x.charAt(0).toUpperCase() + x.slice(1).slice(0, 39));
    setV('');
  };
  return (
    <div className="mt-2 flex gap-2">
      <Input
        value={v}
        maxLength={40}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        placeholder="Another animal (e.g. Horse, Dog)"
        aria-label="Add another animal"
        className="flex-1"
      />
      <Button type="button" variant="outline" onClick={add} disabled={!v.trim()}>
        <Plus /> Add
      </Button>
    </div>
  );
}

/** Adds an owner who came to the drive without signing up, and records their service at once. */
function WalkinDialog({ activity, onClose }: { activity: Activity | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: lookups } = useLookups();
  const [farmId, setFarmId] = useState('');
  const [species, setSpecies] = useState('');
  const [heads, setHeads] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (activity) {
      setFarmId('');
      setSpecies(activity.species !== 'All' ? activity.species : '');
      setHeads('');
      setErrors({});
    }
  }, [activity]);
  const a = activity;
  const farms = (lookups?.farms ?? [])
    .filter((f) => !a || a.barangay === 'ALL' || f.barangay === a.barangay)
    .sort((x, y) => x.name.localeCompare(y.name));
  const kinds = speciesOnFarm(lookups, farmId).filter(
    (k) => !a || a.species === 'All' || k.species === a.species,
  );
  const has = kinds.find((k) => k.species === species)?.head ?? 0;
  const owner = (lookups?.owners ?? []).find(
    (o) => o.id === (lookups?.farms ?? []).find((f) => String(f.id) === farmId)?.ownerId,
  );
  const save = async () => {
    if (!a) return;
    const e: Record<string, string> = {};
    if (!farmId) e.farmId = 'Select the farm';
    if (!species) e.species = 'Select the animal';
    if (!Number(heads) || Number(heads) < 1) e.heads = 'Enter how many head came';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const r = await api.post<{ chipping?: boolean }>(`/api/activities/${a.id}/walkins`, {
        farmId: Number(farmId),
        species,
        heads: Number(heads),
      });
      toast.success(
        r.chipping
          ? 'Walk-in added and marked attended.'
          : 'Walk-in added. The service is on the farm record.',
      );
      await qc.invalidateQueries();
      onClose();
    } catch (x) {
      if (x instanceof ApiError && x.fieldErrors)
        setErrors(Object.fromEntries(Object.entries(x.fieldErrors).map(([k, v]) => [k, v[0]])));
      else toast.error(x instanceof Error ? x.message : 'Could not add the walk-in.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!a}
      onOpenChange={(o) => !o && onClose()}
      title={a ? `Add Walk-in: ${a.title}` : 'Add Walk-in'}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Add and Mark Attended
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Farm *" error={errors.farmId}>
          <Select
            aria-label="Farm"
            value={farmId}
            onChange={(e) => {
              setFarmId(e.target.value);
              if (a?.species === 'All') setSpecies('');
            }}
          >
            <option value="">Select farm...</option>
            {farms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · {f.barangay}
              </option>
            ))}
          </Select>
        </Field>
        {owner && <p className="-mt-2 text-[14px] text-slate-600">Owner: {owner.fullName}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Animal *" error={errors.species}>
            <Select aria-label="Animal" value={species} onChange={(e) => setSpecies(e.target.value)}>
              <option value="">Select...</option>
              {kinds.map((k) => (
                <option key={k.species} value={k.species}>
                  {k.species}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Head *" error={errors.heads} hint={species && has ? `${has} on record` : undefined}>
            <Input
              aria-label="Head"
              inputMode="numeric"
              value={heads}
              onChange={(e) => setHeads(e.target.value)}
            />
          </Field>
        </div>
        {farmId && !kinds.length && (
          <p className="text-[14px] text-amber-700">
            This farm has no {a?.species !== 'All' ? a?.species : 'animals'} on record. Update its head count
            first.
          </p>
        )}
      </div>
    </Dialog>
  );
}
