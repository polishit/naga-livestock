import { AlertTriangle, Camera, CheckCircle2, ImagePlus, Loader2, MapPin, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { MAX_PHOTOS, MAX_PHOTO_MB, formatDistance } from '@livestock/shared';
import { useApi, useLookups } from '@/lib/hooks';
import {
  barangayAt,
  currentPosition,
  distanceFrom,
  fmtStampTime,
  readPhotoGps,
  stampPhoto,
  type GeoInfo,
} from '@/lib/geotag';
import { cn } from '@/lib/utils';
import { Button } from './ui';

/** Location of each stamped photo chosen in this session (for the previews). */
const infoOf = new WeakMap<File, GeoInfo & { barangay: string | null }>();

export interface SavedGeo {
  key: string;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  takenAt: string | null;
  source: string;
  distanceM: number | null;
}

/** Where and when saved photos were taken (staff side). */
export function useGeoPhotos(keys: string[], enabled = true) {
  const q = keys.filter(Boolean).join(',');
  return useApi<SavedGeo[]>(enabled && q ? `/api/geo-photos?keys=${encodeURIComponent(q)}` : null);
}

type FarmPin = {
  id?: number | null;
  name?: string | null;
  lat?: number | string | null;
  lng?: number | string | null;
};

function DistanceNote({
  m,
  warnAt,
  farmName,
  short,
}: {
  m: number | null;
  warnAt: number;
  farmName?: string | null;
  short?: boolean;
}) {
  if (m == null) return null;
  if (m <= warnAt)
    return (
      <p className="flex items-center gap-1 text-[12.5px] font-medium text-brand-strong">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> At the farm ({formatDistance(m)} from its pin)
      </p>
    );
  return (
    <p className="flex items-start gap-1 text-[12.5px] font-medium text-amber-700">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        {short
          ? `${formatDistance(m)} from the farm's map pin`
          : `Taken ${formatDistance(m)} from ${farmName ? `${farmName}'s` : "the farm's"} map pin. Check that this is the right farm, or fix the farm's location.`}
      </span>
    </p>
  );
}

function GeoLines({
  lat,
  lng,
  acc,
  at,
  barangay,
}: {
  lat: number;
  lng: number;
  acc: number | null;
  at: Date | null;
  barangay?: string | null;
}) {
  return (
    <div className="min-w-0 space-y-0.5 text-[12.5px] leading-snug text-slate-600">
      <p className="flex items-center gap-1 font-medium text-slate-800">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-dark" aria-hidden />
        <a
          href={`https://www.google.com/maps?q=${lat},${lng}`}
          target="_blank"
          rel="noreferrer"
          className="truncate hover:underline"
        >
          {lat.toFixed(5)}, {lng.toFixed(5)}
        </a>
        {acc != null && <span className="shrink-0 font-normal text-slate-500">±{acc} m</span>}
      </p>
      {barangay && <p className="truncate">Brgy. {barangay}</p>}
      {at && <p className="truncate">{fmtStampTime(at)}</p>}
    </div>
  );
}

/**
 * Geotag camera (replaces GPS Map Camera): takes a photo with the phone's location and time printed
 * on it, or reads a photo taken with GPS Map Camera. Every photo it adds carries its location.
 */
export function GeoPhotoPicker({
  files,
  onFilesChange,
  existing = [],
  onExistingChange,
  title,
  farm,
  warnMeters,
  required,
  onUseLocation,
  useLocationLabel = 'Use This Location',
  max = MAX_PHOTOS,
  showSaved = true,
  narrow = false,
}: {
  files: File[];
  onFilesChange: (files: File[]) => void;
  existing?: string[];
  onExistingChange?: (keys: string[]) => void;
  /** Printed on the photo, e.g. "Field Visit · Belen Piggery" */
  title?: string;
  /** The farm the photo is for: its distance from the pin is checked */
  farm?: FarmPin | null;
  warnMeters?: number;
  required?: boolean;
  /** Offer to use the photo's location (e.g. for the farm's map pin) */
  onUseLocation?: (p: { lat: number; lng: number; acc: number | null }) => void;
  useLocationLabel?: string;
  max?: number;
  /** Look up where saved photos were taken (staff side only) */
  showSaved?: boolean;
  /** One column, for small dialogs */
  narrow?: boolean;
}) {
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const gps = useRef<Promise<{ lat: number; lng: number; acc: number }> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const warnAt = warnMeters ?? 300;
  const total = existing.length + files.length;
  const saved = useGeoPhotos(existing, showSaved);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const addStamped = async (source: Blob, info: GeoInfo) => {
    setBusy('Printing the location on the photo…');
    const barangay = await barangayAt(info.lat, info.lng);
    const f = await stampPhoto(source, info, {
      title: title ?? null,
      barangay,
      farmId: farm?.id ?? null,
      context: title ?? null,
    });
    infoOf.set(f, { ...info, barangay });
    onFilesChange([...files, f]);
    const d = distanceFrom(info, farm);
    if (d != null && d > warnAt)
      toast.warning(`This photo was taken ${formatDistance(d)} from the farm's map pin.`, {
        description: 'Check that you chose the right farm, or fix the farm location.',
      });
  };

  const fromCamera = async (file: File | undefined) => {
    if (!file) return;
    setBusy('Getting your location…');
    try {
      const p = await (gps.current ?? currentPosition());
      await addStamped(file, { lat: p.lat, lng: p.lng, acc: p.acc, at: new Date(), src: 'CAMERA' });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not get the location.', {
        description: 'The photo was not added: a geotag photo needs the location.',
      });
    } finally {
      gps.current = null;
      setBusy(null);
    }
  };

  const fromGpsApp = async (list: FileList | null) => {
    const picked = Array.from(list ?? []).slice(0, max - total);
    for (const file of picked) {
      if (file.size > MAX_PHOTO_MB * 4 * 1024 * 1024) {
        toast.error(`${file.name} is too large.`);
        continue;
      }
      setBusy('Reading the location saved in the photo…');
      try {
        const g = await readPhotoGps(file);
        if (!g) {
          toast.error(`${file.name} has no location saved in it.`, {
            description:
              'Use "Take Geotag Photo", or turn on location in GPS Map Camera before taking photos.',
          });
          continue;
        }
        await addStamped(file, {
          lat: g.lat,
          lng: g.lng,
          acc: g.acc,
          at: g.at ?? new Date(file.lastModified),
          src: 'GPS_APP',
        });
      } catch {
        toast.error(`Could not read ${file.name}.`);
      } finally {
        setBusy(null);
      }
    }
  };

  const remove = (i: number) => onFilesChange(files.filter((_, j) => j !== i));
  const tile = 'flex min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-2 pr-3';
  const thumb = 'relative h-[76px] w-[76px] shrink-0 overflow-hidden rounded-lg bg-slate-100';
  const xBtn = (label: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="absolute right-1 top-1 rounded-full bg-slate-900/70 p-0.5 text-white hover:bg-red-600"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );

  return (
    <div className="space-y-3">
      {total > 0 && (
        <ul className={cn('grid grid-cols-1 gap-2', !narrow && 'sm:grid-cols-2')}>
          {existing.map((key, i) => {
            const g = saved.data?.find((x) => x.key === key);
            return (
              <li key={key} className={tile}>
                <a href={`/api/files/${key}`} target="_blank" rel="noreferrer" className={thumb}>
                  <img
                    src={`/api/files/${key}`}
                    alt={`Saved photo ${i + 1}`}
                    className="h-full w-full object-cover"
                  />
                  {onExistingChange &&
                    xBtn('Remove photo', () => onExistingChange(existing.filter((k) => k !== key)))}
                </a>
                <div className="min-w-0 flex-1 space-y-1 py-0.5">
                  {g?.lat != null && g.lng != null ? (
                    <>
                      <GeoLines
                        lat={g.lat}
                        lng={g.lng}
                        acc={g.accuracyM}
                        at={g.takenAt ? new Date(g.takenAt) : null}
                      />
                      <DistanceNote m={g.distanceM} warnAt={warnAt} farmName={farm?.name} />
                    </>
                  ) : (
                    <p className="text-[12.5px] text-slate-500">
                      Saved photo{saved.isLoading ? '' : ' (no location)'}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
          {files.map((f, i) => {
            const g = infoOf.get(f);
            return (
              <li key={previews[i]} className={tile}>
                <div className={thumb}>
                  <img
                    src={previews[i]}
                    alt={`Geotag photo ${i + 1}`}
                    className="h-full w-full object-cover"
                  />
                  {xBtn('Remove photo', () => remove(i))}
                </div>
                <div className="min-w-0 flex-1 space-y-1 py-0.5">
                  {g && (
                    <>
                      <GeoLines lat={g.lat} lng={g.lng} acc={g.acc} at={g.at} barangay={g.barangay} />
                      <DistanceNote m={distanceFrom(g, farm)} warnAt={warnAt} farmName={farm?.name} />
                      {onUseLocation && (
                        <button
                          type="button"
                          className="text-[12.5px] font-semibold text-brand-dark hover:underline"
                          onClick={() => onUseLocation({ lat: g.lat, lng: g.lng, acc: g.acc })}
                        >
                          {useLocationLabel}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className={cn('grid grid-cols-1 gap-2', !narrow && 'sm:grid-cols-2')}>
        <Button
          type="button"
          variant={total ? 'outline' : 'default'}
          disabled={!!busy || total >= max}
          onClick={() => {
            // Start the GPS now so the location is ready when the photo comes back.
            gps.current = currentPosition();
            gps.current.catch(() => undefined);
            camRef.current?.click();
          }}
          className="w-full"
        >
          <Camera /> Take Geotag Photo
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!!busy || total >= max}
          onClick={() => galRef.current?.click()}
          className="w-full"
        >
          <ImagePlus /> Use GPS Map Camera Photo
        </Button>
      </div>
      <p
        className={cn('flex items-center gap-1.5 text-[13px]', busy ? 'text-brand-dark' : 'text-slate-500')}
        role="status"
      >
        {busy ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
          </>
        ) : (
          <>
            {total} / {max} photos · the location, barangay, date and time are printed on each photo
            {required ? ' · at least one is required' : ''}
          </>
        )}
      </p>
      <input
        ref={camRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-label="Geotag camera"
        onChange={(e) => {
          void fromCamera(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={galRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic"
        multiple
        className="hidden"
        aria-label="GPS Map Camera photo"
        onChange={(e) => {
          void fromGpsApp(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** Saved geotag photos with where and when each was taken (record pages). */
export function GeoPhotoGallery({
  keys,
  farm,
  warnMeters,
  className,
}: {
  keys: string[];
  farm?: FarmPin | null;
  warnMeters?: number;
  className?: string;
}) {
  const saved = useGeoPhotos(keys);
  if (!keys.length) return null;
  return (
    <ul className={cn('grid grid-cols-1 gap-2 sm:grid-cols-2', className)}>
      {keys.map((key, i) => {
        const g = saved.data?.find((x) => x.key === key);
        return (
          <li key={key} className="flex min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-2 pr-3">
            <a
              href={`/api/files/${key}`}
              target="_blank"
              rel="noreferrer"
              className="h-[76px] w-[76px] shrink-0 overflow-hidden rounded-lg bg-slate-100"
            >
              <img src={`/api/files/${key}`} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            </a>
            <div className="min-w-0 flex-1 space-y-1 py-0.5">
              {g?.lat != null && g.lng != null ? (
                <>
                  <GeoLines
                    lat={g.lat}
                    lng={g.lng}
                    acc={g.accuracyM}
                    at={g.takenAt ? new Date(g.takenAt) : null}
                  />
                  <DistanceNote m={g.distanceM} warnAt={warnMeters ?? 300} farmName={farm?.name} short />
                </>
              ) : (
                <p className="text-[12.5px] text-slate-500">
                  {saved.isLoading ? 'Photo' : 'Photo (no location)'}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The office's geotag photo rule (Settings): required or not, and the distance that warns. */
export function useGeoRule() {
  const { data } = useLookups();
  return { required: data?.geo?.required ?? false, warnMeters: data?.geo?.warnMeters ?? 300 };
}

/**
 * A form section with the geotag camera, its label and its error. `check()` tells whether the
 * required photo is there (and shows the error when it is not).
 */
export function GeoPhotoField({
  label = 'Geotag Photos',
  error,
  required,
  hint,
  className,
  hideLabel,
  ...picker
}: Parameters<typeof GeoPhotoPicker>[0] & {
  label?: string;
  error?: string;
  hint?: string;
  className?: string;
  /** The section around it already names it */
  hideLabel?: boolean;
}) {
  return (
    <fieldset className={cn('min-w-0', className)} aria-invalid={!!error || undefined}>
      <legend className={cn('mb-1.5 text-[14px] font-medium text-slate-700', hideLabel && 'sr-only')}>
        {label}
        {required ? (
          <span className="ml-0.5 font-semibold text-red-600" aria-hidden>
            *
          </span>
        ) : (
          <span className="ml-1 font-normal text-slate-400">(optional)</span>
        )}
      </legend>
      {hint && <p className="mb-2 text-[13px] text-slate-500">{hint}</p>}
      <GeoPhotoPicker {...picker} required={required} />
      {error && (
        <p className="mt-1.5 text-[13px] font-medium text-red-600" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Stop a submit that needs a geotag photo but has none. Returns true when it is fine to save. */
export function checkGeoPhoto(
  form: { setError: (name: any, e: { type: string; message: string }) => void },
  required: boolean,
  count: number,
  what: string,
) {
  if (!required || count > 0) return true;
  form.setError('photoKeys', { type: 'required', message: `Take a geotag photo to record ${what}.` });
  toast.error(`Take a geotag photo to record ${what}.`);
  return false;
}

/** "Required" or "Optional" next to a photo section's heading. */
export function GeoBadge({ required }: { required?: boolean }) {
  return required ? (
    <span className="rounded-md bg-red-50 px-2 py-0.5 text-[12px] font-semibold text-red-700 ring-1 ring-inset ring-red-200">
      Required
    </span>
  ) : (
    <span className="rounded-md bg-slate-50 px-2 py-0.5 text-[12px] font-medium text-slate-500 ring-1 ring-inset ring-slate-200">
      Optional
    </span>
  );
}
