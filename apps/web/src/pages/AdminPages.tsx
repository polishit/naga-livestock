import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { useState } from 'react';
import { MONITORED_DISEASES, liftDaysFor, settingsSchema, type SettingsInput } from '@livestock/shared';
import { useAuth } from '@/lib/auth';
import { useApi, useResetOnOpen, useSave } from '@/lib/hooks';
import { err, useZodForm } from '@/components/forms';
import { Loading, PageHeader } from '@/components/page';
import { Button, Card, CardHeader, Checkbox, Field, Input, Textarea } from '@/components/ui';

/** Download every record as one JSON file (admin). Retries once after refreshing an expired login. */
async function downloadBackup() {
  let res = await fetch('/api/settings/backup', { credentials: 'include' });
  if (res.status === 401) {
    await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
    res = await fetch('/api/settings/backup', { credentials: 'include' });
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Backup failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'backup.json';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function SettingsPage() {
  const { isAdmin } = useAuth();
  const [backingUp, setBackingUp] = useState(false);
  const { data, isLoading } = useApi<SettingsInput>('/api/settings');
  const form = useZodForm(settingsSchema, {});
  useResetOnOpen(!!data, form, (data ?? {}) as any);
  const save = useSave<any>('PUT', '/api/settings', { success: 'Settings saved.', form, offline: false });
  const e = form.formState.errors;
  if (isLoading || !data) return <Loading />;
  return (
    <div>
      <PageHeader
        title="System Settings"
        subtitle="Office details used on reports, and thresholds used by monitoring."
        actions={
          isAdmin && (
            <Button
              variant="outline"
              loading={backingUp}
              onClick={async () => {
                setBackingUp(true);
                try {
                  await downloadBackup();
                  toast.success('Backup downloaded. Keep the file somewhere safe.');
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Backup failed');
                } finally {
                  setBackingUp(false);
                }
              }}
            >
              <Download /> Download Backup
            </Button>
          )
        }
      />
      <form
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        <Card>
          <CardHeader title="Office & Letterhead" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            <Field label="Office Name *" error={err(e, 'officeName')} className="sm:col-span-2">
              <Input {...form.register('officeName')} />
            </Field>
            <Field label="City *" error={err(e, 'cityName')}>
              <Input {...form.register('cityName')} />
            </Field>
            <div />
            <Field label="Letterhead Line 1" error={err(e, 'letterheadLine1')}>
              <Input {...form.register('letterheadLine1')} />
            </Field>
            <Field label="Letterhead Line 2" error={err(e, 'letterheadLine2')}>
              <Input {...form.register('letterheadLine2')} />
            </Field>
            <Field
              label="Office Address"
              error={err(e, 'officeAddress')}
              hint="Printed as “Submitted by” on the laboratory forms"
              className="sm:col-span-2"
            >
              <Input
                {...form.register('officeAddress')}
                placeholder="Del Rosario, Naga City, Camarines Sur"
              />
            </Field>
            <Field label="Office contact no." error={err(e, 'officeContact')}>
              <Input {...form.register('officeContact')} />
            </Field>
            <Field label="Office Email" error={err(e, 'officeEmail')}>
              <Input type="email" {...form.register('officeEmail')} />
            </Field>
          </fieldset>
        </Card>
        <Card>
          <CardHeader title="Monitoring Thresholds" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            <Field label="Default Assessment Radius (m)" error={err(e, 'defaultRadiusMeters')}>
              <Input type="number" min={50} {...form.register('defaultRadiusMeters')} />
            </Field>
            <Field label="Upcoming Vaccination Window (Days)" error={err(e, 'vaccinationUpcomingDays')}>
              <Input type="number" min={1} {...form.register('vaccinationUpcomingDays')} />
            </Field>
            <Field label="Population Update Due After (Days)" error={err(e, 'populationOverdueDays')}>
              <Input type="number" min={1} {...form.register('populationOverdueDays')} />
            </Field>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Sign-In Security" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
            <Field
              label="Wrong Passwords Before Lock"
              error={err(e, 'lockoutAttempts')}
              hint="An account locks itself after this many wrong passwords in a row"
            >
              <Input type="number" min={3} max={20} {...form.register('lockoutAttempts')} />
            </Field>
            <Field
              label="Lock Lasts (Minutes)"
              error={err(e, 'lockoutMinutes')}
              hint="The administrator can unlock it sooner"
            >
              <Input type="number" min={1} {...form.register('lockoutMinutes')} />
            </Field>
            <Field
              label="Sign Out When Idle for (Minutes)"
              error={err(e, 'idleTimeoutMinutes')}
              hint="No tap, key press or scroll for this long"
            >
              <Input type="number" min={5} {...form.register('idleTimeoutMinutes')} />
            </Field>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Owner App Review Rules" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
            <Field
              label="Flag a head count change above (%)"
              error={err(e, 'popFlagPercent')}
              hint="An owner's change larger than this share of the recorded count waits for a reviewer…"
            >
              <Input type="number" min={1} {...form.register('popFlagPercent')} />
            </Field>
            <Field
              label="…and at least (head)"
              error={err(e, 'popFlagMinHeads')}
              hint="Smaller changes are always accepted automatically"
            >
              <Input type="number" min={1} {...form.register('popFlagMinHeads')} />
            </Field>
            <Field
              label="Review Within (Days)"
              error={err(e, 'reviewDays')}
              hint="Registrations and reports waiting longer are marked in red"
            >
              <Input type="number" min={1} {...form.register('reviewDays')} />
            </Field>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Outbreak Follow-Up" />
          <fieldset disabled={!isAdmin} className="space-y-4 p-4">
            <p className="text-[13px] text-slate-500">
              The system reminds the office when these are missed. A monitoring zone is marked “Ready to lift”
              after its waiting period with no new sick farm or case and every farm checked; a staff member
              then lifts it.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="First site visit within (hours)" error={err(e, 'siteVisitHours')}>
                <Input type="number" min={1} {...form.register('siteVisitHours')} />
              </Field>
              <Field label="Visit farms in a new zone within (days)" error={err(e, 'zoneVisitDays')}>
                <Input type="number" min={1} {...form.register('zoneVisitDays')} />
              </Field>
              <Field label="Close a negative case after (days)" error={err(e, 'negativeCloseDays')}>
                <Input type="number" min={1} {...form.register('negativeCloseDays')} />
              </Field>
            </div>
            <div>
              <p className="mb-2 text-[14px] font-medium text-slate-700">
                Waiting Period Before a Zone Can Be Lifted (Days Without New Sick Farms or Cases)
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {MONITORED_DISEASES.map((d) => {
                  const days = (form.watch('liftDays') as Record<string, number> | undefined) ?? {};
                  return (
                    <label
                      key={d}
                      className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"
                    >
                      <span className="min-w-0 text-[14px] text-slate-700">{d}</span>
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        aria-label={`Waiting days for ${d}`}
                        className="w-20 shrink-0 text-right"
                        value={String(
                          days[d] ??
                            liftDaysFor(d, { liftDaysDefault: Number(form.watch('liftDaysDefault')) || 28 }),
                        )}
                        onChange={(ev) =>
                          form.setValue('liftDays', { ...days, [d]: Number(ev.target.value) || 1 } as any, {
                            shouldDirty: true,
                          })
                        }
                      />
                    </label>
                  );
                })}
                <Field label="Other diseases" error={err(e, 'liftDaysDefault')}>
                  <Input type="number" min={1} {...form.register('liftDaysDefault')} />
                </Field>
              </div>
            </div>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Geotag Photos" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Checkbox
                label="Require a geotag photo for field visits, services and finished vaccination activities"
                checked={!!form.watch('requireGeoPhoto')}
                onChange={(c) => form.setValue('requireGeoPhoto', c as any, { shouldDirty: true })}
              />
              <p className="mt-1.5 text-[13px] text-slate-500">
                Staff take the photo with the system's geotag camera (or choose a GPS Map Camera photo). The
                location, barangay, date and time are printed on the photo and saved with the record. Turn
                this off to make the photo optional.
              </p>
            </div>
            <Field
              label="Warn when a photo is farther than (m)"
              error={err(e, 'geoPhotoWarnMeters')}
              hint="From the farm's map pin. Saving is still allowed."
            >
              <Input type="number" min={50} {...form.register('geoPhotoWarnMeters')} />
            </Field>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Scheduling and Manpower" />
          <fieldset disabled={!isAdmin} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
            <Field
              label="Farm visits per staff a day"
              error={err(e, 'visitsPerStaffPerDay')}
              hint="Used for suggested service dates and the Manpower page."
            >
              <Input type="number" min={1} {...form.register('visitsPerStaffPerDay')} />
            </Field>
            <Field
              label="Head per staff at a drive"
              error={err(e, 'headsPerStaffPerDrive')}
              hint="How many staff a vaccination or deworming drive needs."
            >
              <Input type="number" min={10} {...form.register('headsPerStaffPerDrive')} />
            </Field>
            <Field
              label="Unaccounted after (days)"
              error={err(e, 'unaccountedDays')}
              hint="A tagged animal not scanned, served or checked for this long is listed in Livestock Checks."
            >
              <Input type="number" min={30} {...form.register('unaccountedDays')} />
            </Field>
            <Field
              label="Other days off"
              error={err(e, 'extraHolidays')}
              hint="Holy Week and other holidays, one date (YYYY-MM-DD) per line. Weekends and the regular holidays are already skipped."
            >
              <Textarea rows={3} {...form.register('extraHolidays')} placeholder={'2027-03-25\n2027-03-26'} />
            </Field>
          </fieldset>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="RFID Chips" />
          <fieldset disabled={!isAdmin} className="p-4">
            <Checkbox
              label="Accept only Philippine chip numbers (starting with 608)"
              checked={!!form.watch('chipPhOnly')}
              onChange={(c) => form.setValue('chipPhOnly', c as any, { shouldDirty: true })}
            />
            <p className="mt-1.5 text-[13px] text-slate-500">
              Chips follow ISO 11784/11785: a 15-digit number. The first 3 digits are the country (608 for the
              Philippines) or the chip maker. Leave this off to accept chips with a maker code too.
            </p>
          </fieldset>
        </Card>
        {isAdmin ? (
          <div className="flex justify-end lg:col-span-2">
            <Button type="submit" loading={save.isPending}>
              Save Settings
            </Button>
          </div>
        ) : (
          <p className="text-sm text-slate-500 lg:col-span-2">
            Only the System Administrator can change settings.
          </p>
        )}
      </form>
    </div>
  );
}
