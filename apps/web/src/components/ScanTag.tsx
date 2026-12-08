import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  PackageOpen,
  QrCode,
  ScanLine,
  Search,
  UserRound,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fmtChip, scanCode, type ScanPurpose } from '@livestock/shared';
import { getScanMode, scanParams } from '@/lib/scanContext';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { Button, Dialog } from './ui';
import { CameraScanner } from './Qr';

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
export interface ScanOwner {
  id: number;
  code: string;
  fullName: string;
  barangay: string;
  contact: string | null;
  status: string;
  farms: { id: number; code: string; name: string; barangay: string }[];
}
export interface ScanResult {
  found: 'animal' | 'chip' | 'owner' | 'tag' | 'supply' | 'none';
  /** Warnings: reported missing, inside a quarantine area, dead or sold. */
  alerts?: { level: 'danger' | 'warning'; kind: string; text: string }[];
  number: string | null;
  problem?: string | null;
  chip?: { id: number; display: string; statusLabel: string; status: string; kindLabel: string } | null;
  animal: ScanAnimal | null;
  owner?: ScanOwner;
  supply?: {
    id: number;
    code: string;
    name: string;
    unit: string;
    onHand: number;
    status: string | null;
    archived: boolean;
  };
  tag?: {
    id: number;
    code: string;
    status: 'AVAILABLE' | 'USED' | 'VOID';
    voidReason: string | null;
    pendingClaim: { id: number; code: string; species: string } | null;
  };
}

/** Looks up what was scanned or typed: a chip number, a QR code, an ear tag, an Animal ID or an owner number. */
export async function scanLookup(q: string, purpose?: ScanPurpose) {
  const p = await scanParams(purpose);
  p.set('q', q.trim());
  return api.get<ScanResult>(`/api/chips/scan?${p.toString()}`);
}

/**
 * A scan box: an RFID reader types the number and presses Enter (like a keyboard), the camera button
 * reads a QR code, or the number is typed by hand. All three look it up the same way.
 */
export function ScanBox({
  onResult,
  autoFocus = true,
  placeholder = 'QR code, chip number, ear tag or ID',
  busyLabel = 'Looking up…',
  purpose,
  intercept,
}: {
  /** Handle the scanned code yourself instead of looking it up (e.g. a field audit). */
  intercept?: (code: string) => void;
  /** Why it is scanned (for the scan log); by default a lookup, or a checkpoint scan in checkpoint mode. */
  purpose?: ScanPurpose;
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
  const [camera, setCamera] = useState(false);
  // Scans that come in while one is still being looked up wait their turn (a reader can scan
  // the next tag before the answer for the last one is back).
  const queue = useRef<string[]>([]);
  // The latest onResult (a queued scan answers with the page as it is now).
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const working = useRef(false);
  const lookup = async (q: string) => {
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await scanLookup(q, purpose);
      // A QR link is passed on as its code (the part after /s/).
      onResultRef.current(r, scanCode(q));
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'Could not look it up. Check the connection and try again.',
      );
    } finally {
      const next = queue.current.shift();
      if (next) void lookup(next);
      else {
        working.current = false;
        setBusy(false);
        ref.current?.focus();
      }
    }
  };
  const run = async (typed?: string) => {
    const q = (typed ?? value).trim();
    if (!q) return;
    setValue('');
    if (intercept) {
      intercept(q);
      ref.current?.focus();
      return;
    }
    if (working.current) queue.current.push(q);
    else await lookup(q);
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
            aria-label="QR code, chip number, ear tag or ID"
            autoComplete="off"
            placeholder={placeholder}
            className="h-12 w-full rounded-lg border-2 border-brand/40 bg-white pl-10 pr-3 font-mono text-[16px] tracking-wide outline-none placeholder:font-sans placeholder:tracking-normal focus:border-brand"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setCamera(true)}
          className="h-12"
          aria-label="Scan QR with camera"
          title="Scan QR with camera"
        >
          <Camera />
          <span className="hidden sm:inline">Camera</span>
        </Button>
        <Button type="button" onClick={() => void run()} disabled={!value.trim() || busy} className="h-12">
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Find
        </Button>
      </div>
      <CameraScanner
        open={camera}
        onOpenChange={setCamera}
        onCode={(text) => {
          setValue(text);
          void run(text);
        }}
      />
      <p className="mt-1.5 text-[12.5px] text-slate-500">
        {busy
          ? busyLabel
          : 'Use the camera for QR tags. An RFID reader types the chip number here by itself. You can also type it.'}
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
      <div className="space-y-2">
        <ScanAlerts alerts={r.alerts} />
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
            <Button size="sm" variant="outline" onClick={() => go(`/owners/${a.ownerId}`)}>
              Open Owner
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (r.found === 'owner' && r.owner) {
    const o = r.owner;
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-800">
          <UserRound className="h-4 w-4" /> Owner found
        </p>
        <p className="mt-1 text-[18px] font-semibold text-slate-900">{o.fullName}</p>
        <p className="text-[14px] text-slate-700">
          {o.code} · {o.barangay}
          {o.contact ? ` · ${o.contact}` : ''}
          <br />
          {o.farms.length ? `Farms: ${o.farms.map((f) => f.name).join(', ')}` : 'No farm registered yet'}
        </p>
        {o.status !== 'ACTIVE' && (
          <p className="mt-2 flex items-start gap-1.5 text-[13px] font-medium text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This owner is {o.status === 'PENDING'
              ? 'not yet verified'
              : 'not active'}.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => go(`/owners/${o.id}`)}>
            Open Owner
          </Button>
          {canEdit && o.status === 'ACTIVE' && o.farms.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => go(`/animals?register=1&owner=${o.id}`)}>
              Register an Animal for This Owner
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (r.found === 'supply' && r.supply) {
    const x = r.supply;
    return (
      <div className="rounded-xl border border-sky-200 bg-sky-50 p-4">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-sky-900">
          <PackageOpen className="h-4 w-4" /> Supply
        </p>
        <p className="mt-1 text-[18px] font-semibold text-slate-900">{x.name}</p>
        <p className="text-[14px] text-slate-700">
          {x.code} · {x.onHand} {x.unit} in the storeroom
          {x.status && x.status !== 'OK' ? ' · low on stock' : ''}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {canEdit && !x.archived && (
            <>
              <Button size="sm" onClick={() => go(`/supplies?item=${x.id}&do=receive`)}>
                Receive Stock
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => go(`/supplies?item=${x.id}&do=issue`)}
                disabled={x.onHand <= 0}
              >
                Issue
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => go(`/supplies?item=${x.id}`)}>
            Open in Inventory
          </Button>
        </div>
      </div>
    );
  }
  if (r.found === 'tag' && r.tag) {
    const t = r.tag;
    const blank = t.status === 'AVAILABLE' && !t.pendingClaim;
    return (
      <div
        className={cn(
          'rounded-xl border p-4',
          blank ? 'border-sky-200 bg-sky-50' : 'border-amber-200 bg-amber-50',
        )}
      >
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-sky-900">
          <QrCode className="h-4 w-4" /> {blank ? 'Blank QR tag (not on an animal yet)' : 'QR tag'}
        </p>
        <p className="mt-1 font-mono text-[17px] font-semibold text-slate-900">{t.code}</p>
        <p className="text-[14px] text-slate-700">
          {t.pendingClaim
            ? `An owner registered a ${t.pendingClaim.species.toLowerCase()} with this tag (${t.pendingClaim.code}). Check it on Individual Livestock.`
            : t.status === 'VOID'
              ? `Voided: ${t.voidReason ?? 'no reason given'}. Do not use this tag.`
              : t.status === 'USED'
                ? 'Already used.'
                : 'Put it on an animal and register the animal with it.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {blank && canEdit && (
            <Button size="sm" onClick={() => go(`/animals?register=1&tag=${t.code}`)}>
              Register an Animal With This Tag
            </Button>
          )}
          {t.pendingClaim && (
            <Button size="sm" onClick={() => go(`/animals?claim=${t.pendingClaim!.id}`)}>
              Check the Owner's Registration
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => go(`/tags?q=${t.code}`)}>
            Open in QR Tag Stock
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
          {open && getScanMode().checkpoint && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-[13.5px] font-medium text-red-800">
              Checkpoint mode{getScanMode().place ? `: ${getScanMode().place}` : ''}. Change it on the Scan
              Tag page.
            </p>
          )}
          <ScanBox onResult={(r) => setResult(r)} />
          {result && <ScanAnswer r={result} onAction={() => setOpen(false)} />}
        </div>
      </Dialog>
    </>
  );
}

/** Red and amber warnings for a scanned animal (missing, quarantine area, dead or sold). */
export function ScanAlerts({ alerts }: { alerts?: ScanResult['alerts'] }) {
  if (!alerts?.length) return null;
  return (
    <>
      {alerts.map((a) => (
        <div
          key={a.text}
          role="alert"
          className={cn(
            'flex items-start gap-2 rounded-xl border-2 p-3 text-[14.5px] font-semibold',
            a.level === 'danger'
              ? 'border-red-500 bg-red-50 text-red-800'
              : 'border-amber-400 bg-amber-50 text-amber-900',
          )}
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{a.text}</span>
        </div>
      ))}
    </>
  );
}
