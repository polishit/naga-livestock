import { AlertTriangle, CheckCircle2, Loader2, PackageOpen, ScanLine, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fmtChip } from '@livestock/shared';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { Button, Dialog } from './ui';

export interface ScanAnimal {
  id: number;
  code: string;
  earTag: string | null;
  species: string;
  sex: string;
  status: string;
  farmId: number;
  farmName: string;
  ownerId: number;
  ownerName: string;
  ownerContact: string | null;
  barangay: string;
}
export interface ScanResult {
  found: 'animal' | 'chip' | 'none';
  number: string | null;
  problem?: string | null;
  chip: { id: number; display: string; statusLabel: string; status: string; kindLabel: string } | null;
  animal: ScanAnimal | null;
}

/** Looks up what was scanned or typed: a chip number, an ear tag or an Animal ID. */
export const scanLookup = (q: string) =>
  api.get<ScanResult>(`/api/chips/scan?q=${encodeURIComponent(q.trim())}`);

/**
 * A scan box: the reader types the number and presses Enter (like a keyboard). Typing the number by
 * hand does exactly the same, so it works before the office has readers.
 */
export function ScanBox({
  onResult,
  autoFocus = true,
  placeholder = 'Chip number, ear tag or Animal ID',
  busyLabel = 'Looking up…',
}: {
  onResult: (r: ScanResult, typed: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  busyLabel?: string;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) setTimeout(() => ref.current?.focus(), 50);
  }, [autoFocus]);
  const run = async () => {
    const q = value.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await scanLookup(q);
      onResult(r, q);
      setValue('');
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'Could not look it up. Check the connection and try again.',
      );
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };
  return (
    <div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-brand-strong" />
          <input
            ref={ref}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void run();
              }
            }}
            aria-label="Chip number, ear tag or Animal ID"
            autoComplete="off"
            placeholder={placeholder}
            className="h-12 w-full rounded-lg border-2 border-brand/40 bg-white pl-10 pr-3 font-mono text-[16px] tracking-wide outline-none placeholder:font-sans placeholder:tracking-normal focus:border-brand"
          />
        </div>
        <Button type="button" onClick={() => void run()} disabled={!value.trim() || busy} className="h-12">
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Find
        </Button>
      </div>
      <p className="mt-1.5 text-[12.5px] text-slate-500">
        {busy
          ? busyLabel
          : 'A reader types the number here and presses Enter by itself. You can also type it.'}
      </p>
      {error && <p className="mt-1 text-[13px] text-red-600">{error}</p>}
    </div>
  );
}

/** What was found, with the next step. */
export function ScanAnswer({ r, onAction }: { r: ScanResult; onAction?: () => void }) {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const go = (to: string) => {
    onAction?.();
    navigate(to);
  };
  if (r.found === 'animal' && r.animal) {
    const a = r.animal;
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> Animal found
        </p>
        <p className="mt-1 text-[18px] font-semibold text-slate-900">
          {a.code} · {a.species} ({a.sex})
        </p>
        <p className="text-[14px] text-slate-700">
          Owner: <b>{a.ownerName}</b>
          {a.ownerContact ? ` · ${a.ownerContact}` : ''}
          <br />
          Farm: {a.farmName} · {a.barangay}
          {r.chip ? (
            <>
              <br />
              Chip: <span className="font-mono">{r.chip.display}</span>
            </>
          ) : null}
          {a.earTag ? (
            <>
              <br />
              Ear tag: {a.earTag}
            </>
          ) : null}
        </p>
        {a.status !== 'ACTIVE' && (
          <p className="mt-2 flex items-start gap-1.5 text-[13px] font-medium text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This animal is recorded as {a.status.toLowerCase()}.
            {r.chip ? ' Collect the chip and return it for reuse on the animal’s page.' : ''}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => go(`/animals/${a.id}`)}>
            Open Animal
          </Button>
          <Button size="sm" variant="outline" onClick={() => go(`/farms/${a.farmId}`)}>
            Open Farm
          </Button>
        </div>
      </div>
    );
  }
  if (r.found === 'chip' && r.chip) {
    const usable = r.chip.status === 'AVAILABLE';
    return (
      <div
        className={cn(
          'rounded-xl border p-4',
          usable ? 'border-sky-200 bg-sky-50' : 'border-amber-200 bg-amber-50',
        )}
      >
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-sky-900">
          <PackageOpen className="h-4 w-4" /> Chip in stock, not on an animal
        </p>
        <p className="mt-1 font-mono text-[17px] font-semibold text-slate-900">{r.chip.display}</p>
        <p className="text-[14px] text-slate-700">
          {r.chip.kindLabel} · {r.chip.statusLabel}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {usable && canEdit && (
            <Button size="sm" onClick={() => go(`/animals?register=1&chip=${r.number}`)}>
              Register an Animal With This Chip
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => go(`/chips?q=${r.number}`)}>
            Open in Chip Stock
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
        <AlertTriangle className="h-4 w-4 text-amber-600" /> Not registered
      </p>
      {r.number ? (
        <>
          <p className="mt-1 font-mono text-[17px] font-semibold text-slate-900">{fmtChip(r.number)}</p>
          <p className="text-[14px] text-slate-600">{r.problem ?? 'No animal has this chip yet.'}</p>
          {!r.problem && canEdit && (
            <div className="mt-3">
              <Button size="sm" onClick={() => go(`/animals?register=1&chip=${r.number}`)}>
                Register This Chip
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="mt-1 text-[14px] text-slate-600">{r.problem}</p>
      )}
    </div>
  );
}

/** The Scan Tag button in the top bar, with its window. */
export function ScanTagButton() {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setResult(null);
          setOpen(true);
        }}
        aria-label="Scan Tag"
        className="h-10"
      >
        <ScanLine className="h-[18px] w-[18px]" />
        <span className="hidden lg:inline">Scan Tag</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Scan Tag" size="sm" guardChanges={false}>
        <div className="space-y-4">
          <ScanBox onResult={(r) => setResult(r)} />
          {result && <ScanAnswer r={result} onAction={() => setOpen(false)} />}
        </div>
      </Dialog>
    </>
  );
}
