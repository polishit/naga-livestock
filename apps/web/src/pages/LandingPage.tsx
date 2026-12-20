import { Suspense, lazy, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  FileText,
  HandHeart,
  LocateFixed,
  LogIn,
  MessageCircleMore,
  Search,
  Stethoscope,
  UserRoundPlus,
  X,
} from 'lucide-react';
import { distanceMeters, formatDistance } from '@livestock/shared';
import type { MapMe } from '@/components/DiseaseMap';
import { Logo } from '@/components/Logo';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';

const DiseaseMap = lazy(() => import('@/components/DiseaseMap'));

/** What the landing page needs from /api/public/overview (no names, no farm locations). */
interface Overview {
  totals: { owners: number; services: number; confirmedOpen: number };
  cases: {
    code: string;
    disease: string;
    species: string;
    barangay: string;
    lat: number | null;
    lng: number | null;
    reportedAt: string;
  }[];
  zones: {
    code: string;
    disease: string;
    barangay: string;
    lat: number;
    lng: number;
    radiusM: number;
    guidance?: string | null;
    since: string;
    species?: string | null;
  }[];
}

/** 1365 → "1365+", 12 → "12": the design shows round counts with a plus. */
const plus = (n: number) => (n >= 10 ? `${n.toLocaleString()}+` : String(n));

/** The outlined sage drop-down of the map's filters. */
function FilterSelect({
  label,
  value,
  onChange,
  all,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  all: string;
  options: string[];
}) {
  return (
    <label className="relative block min-w-0 flex-1">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full appearance-none truncate rounded-lg border border-brand bg-white pl-4 pr-9 text-[14px] font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
      >
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
    </label>
  );
}

/**
 * The public landing page (signed-out visitors at /): the open disease cases and monitoring areas
 * on a map, the office's numbers, and the ways in: sign in, register, report, message.
 */
export default function LandingPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data } = useApi<Overview>('/api/public/overview');
  const [disease, setDisease] = useState('');
  const [animal, setAnimal] = useState('');
  const [me, setMe] = useState<MapMe | null>(null);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'red' | 'green' | 'slate'; text: string } | null>(null);

  const cases = useMemo(
    () =>
      (data?.cases ?? []).filter(
        (c) => (!disease || c.disease === disease) && (!animal || c.species === animal),
      ),
    [data, disease, animal],
  );
  const zones = useMemo(
    () =>
      (data?.zones ?? []).filter(
        (z) => (!disease || z.disease === disease) && (!animal || !z.species || z.species === animal),
      ),
    [data, disease, animal],
  );
  const diseases = useMemo(
    () => [...new Set([...(data?.cases ?? []), ...(data?.zones ?? [])].map((x) => x.disease))].sort(),
    [data],
  );
  const animals = useMemo(() => [...new Set((data?.cases ?? []).map((c) => c.species))].sort(), [data]);

  /** Signed-in owners go straight to the page; others sign in first and then land there. */
  const go = (to: string) =>
    user?.role === 'OWNER' ? navigate(to) : navigate('/login', { state: { from: to } });

  const findMyFarm = () => {
    if (!navigator.geolocation) {
      setNotice({ tone: 'slate', text: 'This device cannot share its location.' });
      return;
    }
    setLocating(true);
    setNotice(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const here = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
        setMe(here);
        const inside = (data?.zones ?? []).filter(
          (z) => distanceMeters(here.lat, here.lng, z.lat, z.lng) <= z.radiusM,
        );
        if (inside.length) {
          const z = inside[0];
          setNotice({
            tone: 'red',
            text: `You are inside the ${z.disease} monitoring area (Barangay ${z.barangay}). Check your animals every day, and do not move or sell them without asking the City Veterinary Office.`,
          });
          return;
        }
        const near = (data?.zones ?? [])
          .map((z) => ({ z, d: distanceMeters(here.lat, here.lng, z.lat, z.lng) - z.radiusM }))
          .sort((a, b) => a.d - b.d)[0];
        setNotice({
          tone: 'green',
          text: near
            ? `You are not inside a monitoring area. The nearest is ${formatDistance(Math.max(0, near.d))} away (${near.z.disease}, Barangay ${near.z.barangay}).`
            : 'You are not inside a monitoring area. There is none in the city right now.',
        });
      },
      (err) => {
        setLocating(false);
        setNotice({
          tone: 'slate',
          text:
            err.code === err.PERMISSION_DENIED
              ? 'Location is blocked. Allow location for this site in your browser, then try again.'
              : 'Your location could not be found. Try again outside or near a window.',
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const map = (
    <div className="relative h-full w-full">
      <Suspense fallback={<div className="h-full w-full bg-slate-100" />}>
        <DiseaseMap
          cases={cases}
          zones={zones}
          me={me}
          bordered={false}
          fitMaxZoom={13}
          className="h-full w-full"
        />
      </Suspense>
      {notice && (
        <div
          role="status"
          className={cn(
            'absolute inset-x-3 bottom-3 z-[500] flex items-start gap-2 rounded-xl px-3.5 py-3 text-[14px] leading-snug shadow-pop sm:left-auto sm:right-4 sm:max-w-[380px]',
            notice.tone === 'red' && 'bg-red-50 text-red-900 ring-1 ring-red-200',
            notice.tone === 'green' && 'bg-brand-light text-brand-deep ring-1 ring-brand-soft',
            notice.tone === 'slate' && 'bg-white text-slate-800 ring-1 ring-slate-200',
          )}
        >
          <p className="flex-1">{notice.text}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Close"
            className="-mr-1 -mt-0.5 rounded p-0.5 text-current/70 hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#F5F5F5] text-brand">
      <div className="mx-auto flex min-h-[100dvh] max-w-[1440px] flex-col gap-4 p-4 sm:p-5 lg:gap-5 lg:p-6">
        <div className="flex flex-1 flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] lg:gap-6">
          {/* ---------- left: the message and the ways in ---------- */}
          <section className="flex flex-col">
            <header className="pt-1 lg:pl-3 lg:pt-3">
              <Link to="/" aria-label="Naga City Livestock home">
                <Logo small />
              </Link>
            </header>

            <div className="flex flex-1 flex-col justify-center py-8 lg:py-10 lg:pl-8 xl:pl-12">
              <span className="w-fit rounded-full border border-brand px-3.5 py-1 text-[13px] font-medium sm:text-[15px]">
                Animal Health, Closer to Home
              </span>
              <h1 className="mt-4 max-w-[600px] text-[44px] font-semibold leading-[1.04] tracking-[-0.02em] sm:text-[58px] lg:text-[64px] xl:text-[76px]">
                Know what&apos;s happening near your farm
              </h1>
              <p className="mt-5 max-w-[36rem] text-[16px] leading-relaxed sm:text-[17px]">
                See disease updates and monitoring areas around Naga City.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link
                  to="/login"
                  className="inline-flex h-12 min-w-[150px] flex-1 items-center justify-center gap-2.5 rounded-lg bg-brand px-6 text-[18px] font-semibold text-white shadow-sm hover:bg-brand-dark sm:flex-none"
                >
                  <LogIn className="h-5 w-5" /> Login
                </Link>
                <Link
                  to="/register"
                  className="inline-flex h-12 min-w-[150px] flex-1 items-center justify-center gap-2.5 rounded-lg border border-brand bg-white/60 px-6 text-[18px] font-semibold hover:bg-brand-light sm:flex-none"
                >
                  <UserRoundPlus className="h-5 w-5" /> Register
                </Link>
              </div>

              <dl className="mt-10 flex items-stretch gap-6 sm:gap-8 lg:mt-14">
                <div className="flex items-center gap-3">
                  <UserRoundPlus className="h-9 w-9 shrink-0" strokeWidth={1.6} aria-hidden />
                  <div>
                    <dd className="text-[20px] font-semibold leading-tight sm:text-[22px]">
                      {data ? plus(data.totals.owners) : '—'}
                    </dd>
                    <dt className="text-[14px] sm:text-[16px]">Farmers Registered</dt>
                  </div>
                </div>
                <div className="w-px bg-brand/40" aria-hidden />
                <div className="flex items-center gap-3">
                  <HandHeart className="h-9 w-9 shrink-0" strokeWidth={1.6} aria-hidden />
                  <div>
                    <dd className="text-[20px] font-semibold leading-tight sm:text-[22px]">
                      {data ? plus(data.totals.services) : '—'}
                    </dd>
                    <dt className="text-[14px] sm:text-[16px]">Services Provided</dt>
                  </div>
                </div>
              </dl>
            </div>
          </section>

          {/* ---------- right: the disease map ---------- */}
          <section
            aria-label="Disease map"
            className="flex flex-col gap-3 rounded-[24px] bg-white p-3 shadow-card sm:p-4 lg:rounded-[32px]"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={findMyFarm}
                disabled={locating}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-5 text-[14px] font-semibold text-white hover:bg-brand-dark disabled:opacity-70 sm:w-[190px]"
              >
                {locating ? (
                  <LocateFixed className="h-4 w-4 animate-pulse" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
                {locating ? 'Finding You…' : 'Find My Farm'}
              </button>
              <div className="flex flex-1 gap-2">
                <FilterSelect
                  label="Disease"
                  value={disease}
                  onChange={setDisease}
                  all="All Diseases"
                  options={diseases}
                />
                <FilterSelect
                  label="Animal"
                  value={animal}
                  onChange={setAnimal}
                  all="All Animals"
                  options={animals}
                />
              </div>
            </div>
            <div className="isolate h-[380px] overflow-hidden rounded-[18px] sm:h-[460px] lg:h-auto lg:min-h-[520px] lg:flex-1 lg:rounded-[22px] lg:rounded-bl-[120px]">
              {map}
            </div>
            {data && (
              <p className="px-1 text-[13px] text-slate-500">
                {data.totals.confirmedOpen === 0
                  ? 'No confirmed animal disease case is open in the city right now.'
                  : `${cases.length} confirmed case${cases.length === 1 ? '' : 's'} and ${zones.length} monitoring area${zones.length === 1 ? '' : 's'} shown. Tap one for details. Owners and farms are never named.`}
              </p>
            )}
          </section>
        </div>

        {/* ---------- bottom: help ---------- */}
        <section className="flex flex-col gap-4 rounded-[20px] bg-white px-5 py-4 shadow-card sm:flex-row sm:items-center sm:px-7">
          <div className="flex flex-1 items-center gap-4">
            <Stethoscope className="h-10 w-10 shrink-0 text-brand" strokeWidth={1.8} aria-hidden />
            <div className="border-l border-slate-200 pl-4">
              <h2 className="text-[15px] font-semibold text-slate-800">Need Help with your Livestock?</h2>
              <p className="text-[14px] text-slate-600">
                Report a concern or connect with the City Veterinary Office.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
            <button
              type="button"
              onClick={() => go('/app/reports/new')}
              className="inline-flex h-12 items-center justify-center gap-2.5 rounded-lg bg-brand px-6 text-[17px] font-semibold text-white hover:bg-brand-dark"
            >
              <FileText className="h-5 w-5" /> Report a Sick Animal
            </button>
            <button
              type="button"
              onClick={() => go('/app/messages')}
              className="inline-flex h-12 items-center justify-center gap-2.5 rounded-lg border border-brand bg-white px-6 text-[17px] font-semibold text-brand hover:bg-brand-light"
            >
              <MessageCircleMore className="h-5 w-5" /> Message City Vet
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
