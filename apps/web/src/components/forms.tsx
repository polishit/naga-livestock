import { zodResolver } from '@hookform/resolvers/zod';
import { FileText, Loader2, MapPin, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import type { ZodTypeAny } from 'zod';
import { MAX_PHOTOS, MAX_PHOTO_MB } from '@livestock/shared';
import type { AddressLookupState } from '@/lib/hooks';
import { barangayAt } from '@/lib/geotag';
import { Button } from './ui';

/** react-hook-form bound to a shared Zod schema. Values are kept loose (form strings). */
export function useZodForm(schema: ZodTypeAny, defaultValues: Record<string, any> = {}): UseFormReturn<any> {
  return useForm<any>({ resolver: zodResolver(schema) as any, defaultValues, mode: 'onSubmit' });
}

/** Read an error message for a field from a react-hook-form errors object. */
export function err(errors: Record<string, any>, name: string): string | undefined {
  const e = errors[name];
  return e?.message ? String(e.message) : undefined;
}

/**
 * Photo picker: up to MAX_PHOTOS photos, each at most MAX_PHOTO_MB.
 * `existing` are photos already saved (storage keys); `files` are new photos chosen now.
 */
export function PhotoPicker({
  files,
  onFilesChange,
  existing = [],
  onExistingChange,
  max = MAX_PHOTOS,
  maxMb = MAX_PHOTO_MB,
}: {
  files: File[];
  onFilesChange: (files: File[]) => void;
  existing?: string[];
  onExistingChange?: (keys: string[]) => void;
  max?: number;
  maxMb?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  const total = existing.length + files.length;

  const add = (list: FileList | null) => {
    if (!list) return;
    const picked = Array.from(list);
    const ok = picked.filter((f) => f.size <= maxMb * 1024 * 1024);
    if (ok.length < picked.length) {
      toast.error(
        `${picked.length - ok.length} photo(s) skipped — each photo must be ${maxMb} MB or smaller.`,
      );
    }
    const room = max - total;
    if (ok.length > room) toast.error(`You can attach up to ${max} photos. Extra photos were not added.`);
    if (room > 0 && ok.length) onFilesChange([...files, ...ok.slice(0, room)]);
  };

  const tile = 'relative h-20 w-20 overflow-hidden rounded-lg border border-slate-300 bg-white';
  const removeBtn = (onClick: () => void) => (
    <button
      type="button"
      aria-label="Remove photo"
      onClick={onClick}
      className="absolute right-0.5 top-0.5 rounded-full bg-slate-900/70 p-0.5 text-white hover:bg-red-600"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {existing.map((key) => (
          <div key={key} className={tile}>
            <img src={`/api/files/${key}`} alt="Saved photo" className="h-full w-full object-cover" />
            {onExistingChange && removeBtn(() => onExistingChange(existing.filter((k) => k !== key)))}
          </div>
        ))}
        {previews.map((src, i) => (
          <div key={src} className={tile}>
            <img src={src} alt={`New photo ${i + 1}`} className="h-full w-full object-cover" />
            {removeBtn(() => onFilesChange(files.filter((_, j) => j !== i)))}
          </div>
        ))}
        {total === 0 && (
          <div className="flex h-20 w-[112px] items-center justify-center rounded-lg border border-dashed border-slate-400 bg-white text-[13px] text-slate-400">
            No image
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={total >= max}
          onClick={() => ref.current?.click()}
        >
          <Upload /> {total ? 'Add More Photos' : 'Choose Images'}
        </Button>
        <span className="text-[13px] text-slate-500">
          {total} / {max} photos · JPG, PNG or WEBP · max {maxMb} MB each
        </span>
      </div>
      <input
        ref={ref}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** One-line status under a map whose clicks fill in the address. */
export function AddressLookupHint({
  state,
  onApplySuggestion,
}: {
  state: AddressLookupState;
  onApplySuggestion: () => void;
}) {
  if (state.status === 'idle') return null;
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500" role="status">
      {state.status === 'loading' && (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking up the address…
        </>
      )}
      {state.status === 'filled' && (
        <>
          <MapPin className="h-3.5 w-3.5 text-brand-dark" /> Address filled in from the map
          {state.barangay
            ? ` (Barangay ${state.barangay})`
            : ''} — you can edit it.
        </>
      )}
      {state.status === 'kept' && (
        <>
          Kept the address you typed. Map address: “{state.suggestion}”
          <button type="button" className="font-medium text-brand-dark underline" onClick={onApplySuggestion}>
            Use It
          </button>
        </>
      )}
      {state.status === 'failed' && (
        <>Couldn't look up the address (offline or the service is busy). Type it manually.</>
      )}
    </p>
  );
}

/** Warns when the map pin falls in a different barangay from the one chosen (saving is still allowed). */
export function PinBarangayCheck({
  lat,
  lng,
  barangay,
}: {
  lat: number | string | null | undefined;
  lng: number | string | null | undefined;
  barangay: string | null | undefined;
}) {
  const [at, setAt] = useState<string | null>(null);
  const la = lat === '' || lat == null ? NaN : Number(lat);
  const ln = lng === '' || lng == null ? NaN : Number(lng);
  useEffect(() => {
    let live = true;
    if (Number.isNaN(la) || Number.isNaN(ln)) setAt(null);
    else void barangayAt(la, ln).then((b) => live && setAt(b));
    return () => {
      live = false;
    };
  }, [la, ln]);
  if (!at || !barangay || at === barangay) return null;
  return (
    <p role="status" className="mt-1.5 flex items-start gap-1.5 text-[13px] text-amber-700">
      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      The pin is inside Barangay {at}, but the barangay is set to {barangay}. Check the pin or change the
      barangay.
    </p>
  );
}

/** Read-only thumbnails of saved photos; click to open full size. */
export function PhotoGallery({ keys, className = '' }: { keys: string[]; className?: string }) {
  if (!keys.length) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {keys.map((k, i) => (
        <a
          key={k}
          href={`/api/files/${k}`}
          target="_blank"
          rel="noreferrer"
          className="block h-20 w-20 overflow-hidden rounded-lg border border-slate-300 hover:ring-2 hover:ring-brand"
        >
          <img src={`/api/files/${k}`} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
        </a>
      ))}
    </div>
  );
}

const docName = (key: string, i: number) => {
  const ext = key.split('.').pop()?.toUpperCase();
  return `Document ${i + 1}${ext && ext.length <= 4 ? ` (${ext})` : ''}`;
};

/**
 * Attach scanned documents (PDF or photo): a PCIC application, an ownership certificate…
 * `existing` are files already saved (storage keys); `files` are the ones chosen now.
 */
export function DocumentPicker({
  files,
  onFilesChange,
  existing = [],
  onExistingChange,
  max = 5,
  maxMb = MAX_PHOTO_MB,
  label = 'Attach scanned document',
}: {
  files: File[];
  onFilesChange: (files: File[]) => void;
  existing?: string[];
  onExistingChange?: (keys: string[]) => void;
  max?: number;
  maxMb?: number;
  label?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const total = existing.length + files.length;
  const add = (list: FileList | null) => {
    if (!list) return;
    const picked = Array.from(list);
    const ok = picked.filter((f) => f.size <= maxMb * 1024 * 1024);
    if (ok.length < picked.length) toast.error(`Each file must be ${maxMb} MB or smaller.`);
    const room = max - total;
    if (ok.length > room) toast.error(`You can attach up to ${max} files.`);
    if (room > 0 && ok.length) onFilesChange([...files, ...ok.slice(0, room)]);
  };
  const chip =
    'inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[14px] text-slate-700';
  return (
    <div>
      {total > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2">
          {existing.map((key, i) => (
            <li key={key} className={chip}>
              <FileText className="h-4 w-4 shrink-0 text-brand-dark" />
              <a
                href={`/api/files/${key}`}
                target="_blank"
                rel="noreferrer"
                className="truncate hover:underline"
              >
                {docName(key, i)}
              </a>
              {onExistingChange && (
                <button
                  type="button"
                  aria-label={`Remove ${docName(key, i)}`}
                  onClick={() => onExistingChange(existing.filter((k) => k !== key))}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-red-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className={chip}>
              <FileText className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate">{f.name}</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => onFilesChange(files.filter((_, j) => j !== i))}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-red-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={total >= max}
          onClick={() => ref.current?.click()}
        >
          <Upload /> {label}
        </Button>
        <span className="text-[13px] text-slate-500">PDF or photo · max {maxMb} MB each</span>
      </div>
      <input
        ref={ref}
        type="file"
        multiple
        accept="application/pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** Saved documents as links (read-only). */
export function DocumentLinks({ keys, empty = 'No file attached' }: { keys: string[]; empty?: string }) {
  if (!keys.length) return <span className="text-slate-400">{empty}</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      {keys.map((k, i) => (
        <a
          key={k}
          href={`/api/files/${k}`}
          target="_blank"
          rel="noreferrer"
          className="link inline-flex items-center gap-1"
        >
          <FileText className="h-3.5 w-3.5" /> {docName(k, i)}
        </a>
      ))}
    </span>
  );
}
