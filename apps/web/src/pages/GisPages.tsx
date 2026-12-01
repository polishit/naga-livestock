import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  Pause,
  Pencil,
  Play,
  Plus,
  Radar,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BARANGAYS,
  atRiskSpecies,
  CASE_STATUS_LABELS,
  LIVESTOCK_RAISED,
  MONITORED_DISEASES,
  SPECIES,
  SPECIES_COLORS,
  type Species,
  addMonths,
  caseMarkerKind,
  distanceMeters,
  fmtDate,
  fmtMonth,
  fmtNumber,
  isoMonth,
  formatRadius,
  type ReportResult,
} from '@livestock/shared';
import { useAuth } from '@/lib/auth';
import { useApi, useBarangayShapes } from '@/lib/hooks';
import { cn, qs } from '@/lib/utils';
import { ExportButtons } from '@/components/ExportButtons';
import { HEAD_SIZES, MapView } from '@/components/MapView';
import { RadiusSelect } from '@/components/RadiusSelect';
import { ErrorBox, FilterField, FilterSelect, MoreFilters, PageHeader, StatCard } from '@/components/page';
import { LiftZoneDialog, ZoneDialog, type Zone } from './OutreachPages';
import { CaseLegend, CaseStatusBadge, SpeciesChip } from '@/components/status';
import { Badge, Button, Card, CardHeader, Checkbox, Input, Tabs } from '@/components/ui';
import {} from '@/dialogs/surveillance';
import { FarmVisitLauncher } from '@/dialogs/services';
import { LastVisit, RaisedBadge } from '@/components/livestock';
import type { CaseRow, FarmSummary, RadiusResult } from './types';

/* ---------------- Livestock Map ---------------- */

/**
 * Livestock Map: every farm on the map, the barangays shaded by livestock population, and a side
 * panel with the barangay summary (tap a barangay to see its farms and head count).
 */
/**
 * The data of the Livestock Map: farms, barangay boundaries and the head count per barangay with
 * its shading. Shared by the Livestock Map page and the Dashboard, so both show the same map.
 */
function useLivestockMap(species: string, raised: string) {
  const { data: farms } = useApi<FarmSummary[]>('/api/farms');
  const { data: cases } = useApi<CaseRow[]>('/api/cases');
  const { data: shapes } = useBarangayShapes();
  const headOf = (f: FarmSummary) =>
    species ? (f.species.find((s) => s.species === species)?.count ?? 0) : f.total;
  const matches = (f: FarmSummary) =>
    (!species || headOf(f) > 0) && (!raised || f.livestockRaised === raised);
  // Figures per barangay (same livestock filters as the farms).
  const stats = useMemo(() => {
    const out = new Map<string, { farms: number; head: number; openCases: number }>();
    for (const b of BARANGAYS) out.set(b, { farms: 0, head: 0, openCases: 0 });
    for (const f of farms ?? []) {
      const r = out.get(f.barangay);
      if (!r || !matches(f)) continue;
      r.farms += 1;
      r.head += headOf(f);
    }
    for (const c of cases ?? []) {
      const r = out.get(c.barangay);
      if (r && !c.closed && (!species || c.species === species)) r.openCases += 1;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farms, cases, species, raised]);
  const popMax = Math.max(0, ...[...stats.values()].map((s) => s.head));
  const popBreaks = classBreaks(popMax);
  const popColour = (k: number) =>
    GREENS()[popBreaks.length === 1 ? 3 : Math.round((k * 4) / Math.max(1, popBreaks.length - 1))];
  const popFill = (b: string) => {
    const v = stats.get(b)?.head ?? 0;
    if (!v) return ZERO_FILL;
    return popColour(
      Math.max(
        0,
        popBreaks.findIndex(([lo, hi]) => v >= lo && v <= hi),
      ),
    );
  };
  // Farms with an open disease case get a red ring; active monitoring zones are drawn as circles.
  const { data: zones } = useApi<Zone[]>('/api/zones');
  const caseFarms = useMemo(
    () => new Set((cases ?? []).filter((c) => !c.closed && !c.voided).map((c) => c.farmId)),
    [cases],
  );
  const zoneCircles = (zones ?? [])
    .filter((z) => z.status === 'ACTIVE')
    .map((z) => ({ lat: z.lat, lng: z.lng, radius: z.radiusM, dashed: true }));
  /** The farms as Livestock Map dots (colour = main livestock, size = heads). */
  const dots = (list: FarmSummary[]) =>
    list.map((f) => ({ ...f, total: headOf(f), bySize: true, alert: caseFarms.has(f.id) }));
  return {
    farms,
    shapes,
    stats,
    headOf,
    matches,
    popMax,
    popBreaks,
    popColour,
    popFill,
    dots,
    zoneCircles,
    caseFarms,
  };
}

/** The main livestock of a farm (most heads). */
const mainSpecies = (f: FarmSummary) =>
  [...f.species].sort((a, b) => b.count - a.count)[0]?.species as Species | undefined;

/**
 * The key of the Livestock Map: what the dot colours, dot sizes, red rings, dashed circles and
 * barangay shading mean. Folded on phones (tap to open), open on wider screens.
 */
function LivestockLegend({
  shade,
  popBreaks,
  popColour,
  farms,
  zones,
  alerts,
}: {
  shade: boolean;
  popBreaks: [number, number][];
  popColour: (k: number) => string;
  farms: FarmSummary[];
  zones: number;
  alerts: number;
}) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640);
  const present = SPECIES.filter((sp) => farms.some((f) => mainSpecies(f) === sp));
  return (
    <div
      role="group"
      aria-label="Map legend"
      className="mb-2 rounded-xl border border-slate-200 bg-white text-[12.5px] text-slate-700"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Map Legend</span>
        <ChevronDown className={cn('h-4 w-4 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="grid gap-3 border-t border-slate-100 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="mb-1 font-semibold text-slate-600">Dot colour: main livestock</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {(present.length ? present : SPECIES.slice(0, 4)).map((sp) => (
                <span key={sp} className="inline-flex items-center gap-1">
                  <span
                    className="h-3 w-3 rounded-full border-2 border-white shadow"
                    style={{ background: SPECIES_COLORS[sp] }}
                  />
                  {sp}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1 font-semibold text-slate-600">Dot size: number of heads</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {HEAD_SIZES.map((h) => (
                <span key={h.label} className="inline-flex items-center gap-1">
                  <span
                    className="rounded-full bg-slate-500"
                    style={{ width: h.px * 0.8, height: h.px * 0.8 }}
                  />
                  {h.label}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1 font-semibold text-slate-600">Disease</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="h-3 w-3 rounded-full bg-slate-400 shadow-[0_0_0_2px_#dc2626]" /> Open case on
                the farm
                {alerts ? ` (${alerts})` : ''}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-3 w-4 rounded-full border-2 border-dashed border-red-600 bg-red-50" />{' '}
                Monitoring zone
                {zones ? ` (${zones})` : ''}
              </span>
            </div>
          </div>
          {shade && (
            <div>
              <p className="mb-1 font-semibold text-slate-600">Barangay shading: livestock heads</p>
              <div className="flex items-center gap-1">
                <span className="text-slate-500">Fewer</span>
                <span className="h-3 w-4 rounded-sm" style={{ background: ZERO_FILL }} title="0" />
                {popBreaks.map(([lo, hi], k) => (
                  <span
                    key={k}
                    className="h-3 w-4 rounded-sm"
                    style={{ background: popColour(k) }}
                    title={lo === hi ? fmtNumber(lo) : `${fmtNumber(lo)}–${fmtNumber(hi)}`}
                  />
                ))}
                <span className="text-slate-500">More</span>
              </div>
              {popBreaks.length > 0 && (
                <p className="mt-0.5 text-[11.5px] text-slate-500">
                  0 to {fmtNumber(popBreaks[popBreaks.length - 1][1])} heads per barangay
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The Livestock Map itself (farms + barangays shaded by head count), as on the Livestock Map page.
 * Used on the Dashboard; tapping a farm opens it, tapping a barangay opens the full map there.
 */
export function LivestockMapView({
  barangay = '',
  species = '',
  className,
}: {
  barangay?: string;
  species?: string;
  className?: string;
}) {
  const navigate = useNavigate();
  const {
    farms,
    shapes,
    stats,
    matches,
    popMax,
    popBreaks,
    popColour,
    popFill,
    dots,
    zoneCircles,
    caseFarms,
  } = useLivestockMap(species, '');
  const shown = (farms ?? []).filter((f) => f.mapped && matches(f) && (!barangay || f.barangay === barangay));
  return (
    <div>
      <LivestockLegend
        shade
        popBreaks={popBreaks}
        popColour={popColour}
        farms={shown}
        zones={zoneCircles.length}
        alerts={shown.filter((f) => caseFarms.has(f.id)).length}
      />
      <MapView
        className={className}
        farms={dots(shown)}
        circles={zoneCircles}
        areas={
          shapes
            ? {
                data: shapes,
                fill: popFill,
                label: (b) => `${b}: ${fmtNumber(stats.get(b)?.head ?? 0)} head`,
                onClick: (b) => navigate(`/gis-map?barangay=${encodeURIComponent(b)}`),
                selected: barangay || null,
                version: `pop|${species}|${popMax}`,
              }
            : undefined
        }
        onFarmClick={(f) => navigate(`/farms/${f.id}`)}
        fitKey={`${barangay}${species}`}
      />
    </div>
  );
}

export function GisMapPage() {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [barangay, setBarangay] = useState(params.get('barangay') ?? '');
  const [species, setSpecies] = useState('');
  const [raised, setRaised] = useState('');
  const [shade, setShade] = useState(true);
  const [panel, setPanel] = useState<'barangays' | 'farms'>('barangays');
  const [selFarmId, setSelFarmId] = useState<number | null>(null);
  const [visitFarm, setVisitFarm] = useState<number | null>(null);
  const {
    farms,
    shapes,
    stats,
    headOf,
    matches,
    popMax,
    popBreaks,
    popColour,
    popFill,
    dots,
    zoneCircles,
    caseFarms,
  } = useLivestockMap(species, raised);
  const shownFarms = useMemo(
    () =>
      (farms ?? [])
        .filter((f) => f.mapped && matches(f))
        .filter((f) => !barangay || f.barangay === barangay)
        .filter((f) => !q || `${f.name} ${f.ownerName} ${f.code}`.toLowerCase().includes(q.toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [farms, species, raised, q, barangay],
  );
  const head = shownFarms.reduce((a, f) => a + headOf(f), 0);
  // Head on farms that match but have no map pin (counted in the summary, not drawn on the map).
  const unpinnedHead = (farms ?? [])
    .filter((f) => !f.mapped && matches(f))
    .filter((f) => !barangay || f.barangay === barangay)
    .reduce((a, f) => a + headOf(f), 0);
  const ranked = [...BARANGAYS].sort(
    (a, b) => (stats.get(b)?.head ?? 0) - (stats.get(a)?.head ?? 0) || a.localeCompare(b),
  );
  const totalHead = [...stats.values()].reduce((a, s) => a + s.head, 0);
  const selFarm = selFarmId ? (farms ?? []).find((f) => f.id === selFarmId) : undefined;
  const sel = barangay ? stats.get(barangay) : undefined;
  const pickBarangay = (b: string) => {
    setBarangay((cur) => (cur === b ? '' : b));
    setSelFarmId(null);
  };

  return (
    <div>
      <PageHeader
        title="Livestock Map"
        subtitle={`${shownFarms.length} farms on the map · ${fmtNumber(head)} head${barangay ? ` in ${barangay}` : ''}${
          unpinnedHead && !q ? ` (+${fmtNumber(unpinnedHead)} head on farms not yet pinned)` : ''
        }`}
      />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search farm or owner"
          className="w-full sm:w-64"
          aria-label="Search farm or owner"
        />
        <FilterSelect
          label="Barangay"
          value={barangay}
          onChange={(v) => (setBarangay(v), setSelFarmId(null))}
          options={BARANGAYS}
          all="All barangays"
          className="w-[calc(50%-4px)] sm:w-48"
        />
        <MoreFilters
          active={[species, raised].filter(Boolean).length + (shade ? 0 : 1)}
          onClear={() => (setSpecies(''), setRaised(''), setShade(true))}
        >
          <FilterSelect
            label="Livestock"
            value={species}
            onChange={setSpecies}
            options={SPECIES}
            all="All livestock"
          />
          <FilterSelect
            label="Farm (Livestock Raised)"
            value={raised}
            onChange={setRaised}
            options={LIVESTOCK_RAISED}
            all="All farms"
          />
          <Checkbox label="Shade barangays by head count" checked={shade} onChange={setShade} />
        </MoreFilters>
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]">
        <div>
          <LivestockLegend
            shade={shade}
            popBreaks={popBreaks}
            popColour={popColour}
            farms={shownFarms}
            zones={zoneCircles.length}
            alerts={shownFarms.filter((f) => caseFarms.has(f.id)).length}
          />
          <MapView
            className="h-[440px] lg:h-[620px]"
            farms={dots(shownFarms).map((f) => ({ ...f, selected: selFarm?.id === f.id }))}
            circles={zoneCircles}
            areas={
              shapes
                ? {
                    data: shapes,
                    fill: shade ? popFill : () => 'transparent',
                    label: (b) => `${b}: ${fmtNumber(stats.get(b)?.head ?? 0)} head`,
                    onClick: pickBarangay,
                    selected: barangay || null,
                    outlineOnly: !shade,
                    version: `pop|${species}|${raised}|${popMax}|${shade}`,
                  }
                : undefined
            }
            onFarmClick={(f) => setSelFarmId(f.id)}
            fitKey={`${barangay}${species}${raised}`}
          />
          <p className="mt-1 text-[12px] text-slate-400">
            Tap a farm for its details, or a barangay to see its summary. Barangay boundaries: PSA / NAMRIA.
          </p>
        </div>
        <div className="space-y-4">
          {selFarm && (
            <Card>
              <CardHeader
                title={selFarm.name}
                actions={
                  <button
                    type="button"
                    className="rounded p-1 text-slate-500 hover:bg-slate-100"
                    aria-label="Close"
                    onClick={() => setSelFarmId(null)}
                  >
                    <X className="h-5 w-5" />
                  </button>
                }
              />
              <div className="space-y-1.5 px-4 py-3 text-[15px] text-slate-700">
                <div className="flex flex-wrap items-center gap-2">
                  <RaisedBadge value={selFarm.livestockRaised} />
                  <span className="text-[13px] text-slate-500">
                    {selFarm.code} · {selFarm.barangay}
                  </span>
                </div>
                <div>Owner: {selFarm.ownerName}</div>
                <div className="flex flex-wrap gap-1">
                  {selFarm.species
                    .filter((s) => s.count > 0)
                    .map((s) => (
                      <SpeciesChip key={s.species} species={s.species} count={s.count} />
                    ))}
                </div>
                <div className="text-[14px]">
                  Last visit: <LastVisit at={selFarm.lastVisitAt} purpose={selFarm.lastVisitPurpose} />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="outline" size="xs" onClick={() => navigate(`/farms/${selFarm.id}`)}>
                    Open Farm
                  </Button>
                  {canEdit && (
                    <>
                      <Button size="xs" onClick={() => setVisitFarm(selFarm.id)}>
                        <ClipboardCheck /> Record Visit
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => navigate(`/cases/new?farm=${selFarm.id}`)}
                      >
                        <Plus /> Report Disease
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          )}
          {barangay && sel && (
            <Card>
              <CardHeader
                title={`Barangay ${barangay}`}
                actions={
                  <button
                    type="button"
                    className="rounded p-1 text-slate-500 hover:bg-slate-100"
                    aria-label="Show all barangays"
                    onClick={() => setBarangay('')}
                  >
                    <X className="h-5 w-5" />
                  </button>
                }
              />
              <div className="grid grid-cols-3 gap-2 px-4 py-3 text-center">
                <div>
                  <div className="text-[20px] font-semibold text-slate-900">{fmtNumber(sel.farms)}</div>
                  <div className="text-[12px] text-slate-500">Farms</div>
                </div>
                <div>
                  <div className="text-[20px] font-semibold text-slate-900">{fmtNumber(sel.head)}</div>
                  <div className="text-[12px] text-slate-500">Head</div>
                </div>
                <div>
                  <div
                    className={cn(
                      'text-[20px] font-semibold',
                      sel.openCases ? 'text-red-700' : 'text-slate-900',
                    )}
                  >
                    {sel.openCases}
                  </div>
                  <div className="text-[12px] text-slate-500">Open Cases</div>
                </div>
              </div>
            </Card>
          )}
          <Card className="flex max-h-[560px] flex-col overflow-hidden">
            <div className="border-b border-slate-100 px-3 pt-3">
              <Tabs
                value={panel}
                onChange={setPanel}
                tabs={[
                  { id: 'barangays', label: 'Barangay Summary' },
                  { id: 'farms', label: `Farms (${shownFarms.length})` },
                ]}
              />
            </div>
            {panel === 'barangays' ? (
              <ul className="flex-1 overflow-y-auto">
                <li className="px-4 py-2 text-[13px] text-slate-500">
                  {fmtNumber(totalHead)} head in total{species ? ` (${species})` : ''}. Tap one to filter the
                  map.
                </li>
                {ranked.map((b) => {
                  const v = stats.get(b)!;
                  return (
                    <li key={b}>
                      <button
                        type="button"
                        onClick={() => pickBarangay(b)}
                        className={cn(
                          'w-full border-b border-slate-100 px-4 py-2 text-left hover:bg-slate-50',
                          barangay === b && 'bg-brand-light',
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 text-[15px]">
                          <span className="text-slate-900">{b}</span>
                          <span className="font-medium text-slate-700">{fmtNumber(v.head)}</span>
                        </span>
                        <span className="mt-1 block h-1.5 rounded-full bg-slate-100">
                          <span
                            className="block h-1.5 rounded-full"
                            style={{
                              width: `${popMax ? (v.head / popMax) * 100 : 0}%`,
                              background: popFill(b),
                            }}
                          />
                        </span>
                        <span className="mt-0.5 block text-[12px] text-slate-500">
                          {v.farms} farm{v.farms === 1 ? '' : 's'}
                          {v.openCases ? ` · ${v.openCases} open case${v.openCases === 1 ? '' : 's'}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="flex-1 overflow-y-auto">
                {shownFarms.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => setSelFarmId(f.id)}
                      className={cn(
                        'w-full border-b border-slate-100 px-4 py-2 text-left hover:bg-slate-50',
                        selFarm?.id === f.id && 'bg-brand-light',
                      )}
                    >
                      <span className="block text-[15px] text-slate-900">{f.name}</span>
                      <span className="block text-[12px] text-slate-500">
                        {f.barangay} · {f.livestockRaised} · {headOf(f)} head
                      </span>
                    </button>
                  </li>
                ))}
                {!shownFarms.length && (
                  <li className="p-4 text-sm text-slate-500">No farms for these filters.</li>
                )}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {visitFarm && (
        <FarmVisitLauncher
          open
          onOpenChange={(o) => !o && setVisitFarm(null)}
          farmId={visitFarm}
          defaultPurpose="ROUTINE"
        />
      )}
    </div>
  );
}

/* ---------------- Disease Monitoring ---------------- */

type MonitorView = 'map' | 'timeline' | 'zones';

/**
 * Disease Monitoring: one page for following an outbreak. The map shows the disease reports, the
 * monitoring zones and the farms around a case; the timeline replays the cases month by month;
 * "Farms in Radius" lists the farms to visit around one case; "Monitoring Zones" manages the zones.
 */
export function DiseaseMonitoringPage() {
  const [params, setParams] = useSearchParams();
  // "radius" (Farms in Radius) and "zones" (Monitoring Zones) are one view now.
  const raw = params.get('view') === 'radius' ? 'zones' : (params.get('view') as MonitorView | null);
  const view: MonitorView = raw && ['map', 'timeline', 'zones'].includes(raw) ? raw : 'map';
  // Each view keeps its own address parameters; switching starts it fresh.
  const setView = (v: MonitorView) => setParams(v === 'map' ? {} : { view: v }, { replace: true });
  const [disease, setDisease] = useState(params.get('disease') ?? '');
  const [barangay, setBarangay] = useState(params.get('barangay') ?? '');
  const [caseState, setCaseState] = useState<'open' | 'all'>('open');
  const [species, setSpecies] = useState('');
  const [radius, setRadius] = useState(Number(params.get('radius')) || 1000);
  const { data: all } = useApi<CaseRow[]>('/api/cases');
  const diseases = [...new Set([...MONITORED_DISEASES, ...(all ?? []).map((c) => c.disease)])];
  const filters = view === 'map' || view === 'timeline';
  return (
    <div>
      <PageHeader
        title="Disease Monitoring"
        subtitle="Disease reports, monitoring zones and the farms around each case, on one map, plus a month-by-month replay."
      />
      <Tabs
        className="mb-4"
        value={view}
        onChange={setView}
        tabs={[
          { id: 'map', label: 'Map' },
          { id: 'timeline', label: 'Outbreak Timeline' },
          { id: 'zones', label: 'Farms & Zones' },
        ]}
      />
      {filters && (
        <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
          <FilterSelect
            label="Disease"
            value={disease}
            onChange={setDisease}
            options={diseases}
            all="All diseases"
            className="w-[calc(50%-4px)] sm:w-60"
          />
          <FilterSelect
            label="Barangay"
            value={barangay}
            onChange={setBarangay}
            options={BARANGAYS}
            all="All barangays"
            className="w-[calc(50%-4px)] sm:w-48"
          />
          {view === 'map' && (
            <MoreFilters
              active={
                [species, caseState === 'all' ? 'x' : '', radius !== 1000 ? 'x' : ''].filter(Boolean).length
              }
              onClear={() => (setSpecies(''), setCaseState('open'), setRadius(1000))}
            >
              <FilterSelect
                label="Reports"
                value={caseState}
                onChange={(v) => setCaseState((v || 'open') as 'open' | 'all')}
                options={[
                  { value: 'open', label: 'Open Reports' },
                  { value: 'all', label: 'All reports (incl. closed)' },
                ]}
              />
              <FilterSelect
                label="Livestock"
                value={species}
                onChange={setSpecies}
                options={SPECIES}
                all="All livestock"
              />
              <FilterField label="Radius around a case">
                <RadiusSelect value={radius} onChange={setRadius} className="w-full" />
              </FilterField>
            </MoreFilters>
          )}
        </Card>
      )}
      {view === 'map' && (
        <CaseMap
          disease={disease}
          barangay={barangay}
          species={species}
          caseState={caseState}
          radius={radius}
          onFarmsInRadius={(id) => setParams({ view: 'zones', case: String(id), radius: String(radius) })}
        />
      )}
      {view === 'timeline' && <OutbreakTimeline disease={disease} barangay={barangay} />}
      {view === 'zones' && <FarmsAndZones />}
    </div>
  );
}

/** The live map of Disease Monitoring: cases, monitoring zones and the farms around a selected case. */
function CaseMap({
  disease,
  barangay,
  species,
  caseState,
  radius,
  onFarmsInRadius,
}: {
  disease: string;
  barangay: string;
  species: string;
  caseState: 'open' | 'all';
  radius: number;
  onFarmsInRadius: (caseId: number) => void;
}) {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const [params] = useSearchParams();
  const [selId, setSelId] = useState<number | null>(Number(params.get('case')) || null);
  const [visitFarm, setVisitFarm] = useState<{ id: number; caseId?: number } | null>(null);
  const { data: farms } = useApi<FarmSummary[]>('/api/farms');
  const { data: cases } = useApi<CaseRow[]>(`/api/cases${qs({ barangay, species, state: caseState })}`);
  const { data: zones } =
    useApi<{ id: number; caseId: number | null; radiusM: number; status: string; code: string }[]>(
      '/api/zones',
    );
  const { data: shapes } = useBarangayShapes();
  const shownCases = (cases ?? []).filter((c) => !disease || c.disease === disease);
  const mappedCases = shownCases.filter((c) => c.mapped);
  const selCase = selId ? (cases ?? []).find((c) => c.id === selId) : undefined;
  const nearSel = useMemo(() => {
    if (!selCase?.mapped) return [];
    // Only farms raising livestock the disease can infect (e.g. pigs for ASF).
    const risk = atRiskSpecies(selCase.disease, selCase.species);
    return (farms ?? [])
      .filter((f) => f.mapped && f.id !== selCase.farmId)
      .filter((f) => f.species.some((s) => s.count > 0 && risk.includes(s.species)))
      .map((f) => ({ f, d: Math.round(distanceMeters(selCase.lat!, selCase.lng!, f.lat!, f.lng!)) }))
      .filter((x) => x.d <= radius)
      .sort((a, b) => a.d - b.d);
  }, [selCase, farms, radius]);
  // Active monitoring zones are drawn around their case; the selected case gets the chosen radius.
  const byId = new Map((cases ?? []).map((c) => [c.id, c]));
  const zoneRings = (zones ?? [])
    .filter((z) => z.status === 'ACTIVE' && z.caseId && byId.get(z.caseId)?.mapped)
    .map((z) => {
      const c = byId.get(z.caseId!)!;
      return { lat: c.lat!, lng: c.lng!, radius: z.radiusM };
    });
  const rings = selCase?.mapped
    ? [...zoneRings, { lat: selCase.lat!, lng: selCase.lng!, radius }]
    : zoneRings;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]">
      <div>
        <CaseLegend>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-full border-2 border-red-500 bg-red-100" />
            Monitoring zone / {formatRadius(
              radius,
            )} around the selected case
          </span>
        </CaseLegend>
        <MapView
          className="h-[440px] lg:h-[620px]"
          farms={selCase ? nearSel.map(({ f }) => f) : []}
          cases={mappedCases}
          circles={rings}
          areas={
            shapes
              ? {
                  data: shapes,
                  fill: () => 'transparent',
                  label: (n) => n,
                  outlineOnly: true,
                  version: 'outline',
                }
              : undefined
          }
          onCaseClick={(c) => setSelId(c.id)}
          focusCircle={selCase?.mapped ? { lat: selCase.lat!, lng: selCase.lng!, radius } : undefined}
          fitKey={`${barangay}${species}${disease}|${selCase?.id ?? ''}`}
        />
        <p className="mt-1 text-[12px] text-slate-400">
          Tap a case to see the farms around it. Farms are shown only around the selected case.
        </p>
      </div>
      <div className="space-y-4">
        {selCase && (
          <Card>
            <CardHeader
              title={`${selCase.code} · ${selCase.disease}`}
              actions={
                <button
                  type="button"
                  className="rounded p-1 text-slate-500 hover:bg-slate-100"
                  aria-label="Close"
                  onClick={() => setSelId(null)}
                >
                  <X className="h-5 w-5" />
                </button>
              }
            />
            <div className="space-y-1.5 px-4 py-3 text-[15px] text-slate-700">
              <CaseStatusBadge status={selCase.status} />
              <div>
                {selCase.farmName} · {selCase.barangay}
              </div>
              <div>
                {selCase.species} · {selCase.affected} affected · {selCase.deaths} deaths · reported{' '}
                {fmtDate(selCase.reportedAt)}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="outline" size="xs" onClick={() => navigate(`/cases/${selCase.id}`)}>
                  Open Report
                </Button>
                <Button size="xs" onClick={() => onFarmsInRadius(selCase.id)}>
                  <Radar /> Farms in Radius
                </Button>
              </div>
            </div>
            {selCase.mapped ? (
              <div className="border-t border-slate-100">
                <div className="px-4 pt-3 text-[13px] font-medium text-slate-600">
                  {nearSel.length} farm(s) with {atRiskSpecies(selCase.disease, selCase.species).join(', ')}{' '}
                  within {formatRadius(radius)} (ground-zero farm not included)
                </div>
                <ul className="max-h-[260px] overflow-y-auto py-1">
                  {nearSel.map(({ f, d }) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 px-4 py-1.5">
                      <Link to={`/farms/${f.id}`} className="min-w-0">
                        <span className="block truncate text-[14px] text-slate-900">{f.name}</span>
                        <span className="block text-[12px] text-slate-500">
                          {d} m · {f.total} head ·{' '}
                          {f.lastVisitAt ? `visited ${fmtDate(f.lastVisitAt)}` : 'not visited'}
                        </span>
                      </Link>
                      {canEdit && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setVisitFarm({ id: f.id, caseId: selCase.id })}
                        >
                          Visit
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="border-t border-slate-100 px-4 py-3 text-[14px] text-slate-500">
                This case has no map location yet. Open the report to geotag it.
              </p>
            )}
          </Card>
        )}
        <Card className="flex max-h-[420px] flex-col overflow-hidden">
          <CardHeader title={`Disease Reports (${shownCases.length})`} />
          <ul className="flex-1 overflow-y-auto">
            {shownCases.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => (c.mapped ? setSelId(c.id) : navigate(`/cases/${c.id}`))}
                  className={cn(
                    'flex w-full items-start justify-between gap-2 border-b border-slate-100 px-4 py-2 text-left hover:bg-slate-50',
                    selCase?.id === c.id && 'bg-brand-light',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block text-[15px] text-slate-900">{c.disease}</span>
                    <span className="block text-[12px] text-slate-500">
                      {c.code} · {c.barangay}
                      {!c.mapped && ' · no map location'}
                    </span>
                  </span>
                  <span className="shrink-0">
                    <CaseStatusBadge status={c.status} />
                  </span>
                </button>
              </li>
            ))}
            {!shownCases.length && (
              <li className="p-4 text-sm text-slate-500">No disease reports for these filters.</li>
            )}
          </ul>
        </Card>
      </div>
      {visitFarm && (
        <FarmVisitLauncher
          open
          onOpenChange={(o) => !o && setVisitFarm(null)}
          farmId={visitFarm.id}
          defaultPurpose={visitFarm.caseId ? 'MONITORING' : 'ROUTINE'}
          defaultCaseId={visitFarm.caseId}
        />
      )}
    </div>
  );
}

/** Replay the cases month by month (the outbreak date slider). */
function OutbreakTimeline({ disease, barangay }: { disease: string; barangay: string }) {
  const { data, error } = useApi<CaseRow[]>('/api/cases?state=all');
  const { data: shapes } = useBarangayShapes();
  const cases = useMemo(
    () =>
      (data ?? []).filter(
        (c) => (!disease || c.disease === disease) && (!barangay || c.barangay === barangay),
      ),
    [data, disease, barangay],
  );
  const months = useMemo(() => {
    if (!cases.length) return [isoMonth()];
    const first = cases.map((c) => c.reportedAt.slice(0, 7)).sort()[0];
    const out: string[] = [];
    for (let m = first; m <= isoMonth(); m = addMonths(m, 1)) out.push(m);
    return out;
  }, [cases]);
  const [idx, setIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const i = idx ?? months.length - 1;
  const month = months[Math.min(i, months.length - 1)];
  const timer = useRef<ReturnType<typeof setInterval>>();

  useEffect(() => {
    if (!playing) return;
    timer.current = setInterval(() => {
      setIdx((cur) => {
        const n = (cur ?? months.length - 1) + 1;
        if (n >= months.length) {
          setPlaying(false);
          return months.length - 1;
        }
        return n;
      });
    }, 1300);
    return () => clearInterval(timer.current);
  }, [playing, months.length]);

  const play = () => {
    // Pressing play at the last month starts again from the first month.
    if (i >= months.length - 1) setIdx(0);
    setPlaying((p) => !p);
  };

  const reportedIn = (c: CaseRow) => c.reportedAt.slice(0, 7);
  const closedIn = (c: CaseRow) => (c.closedAt ? c.closedAt.slice(0, 7) : null);
  const active = cases.filter((c) => reportedIn(c) <= month && (!closedIn(c) || closedIn(c)! >= month));
  const fresh = active.filter((c) => reportedIn(c) === month);
  const closedNow = cases.filter((c) => closedIn(c) === month);
  const mapped = active.filter((c) => c.mapped);
  const perMonth = months.map((m) => cases.filter((c) => reportedIn(c) === m).length);
  const peak = Math.max(1, ...perMonth);

  return (
    <div>
      <p className="mb-3 text-[14px] text-slate-600">
        Replay the disease cases month by month to see where an outbreak started and how it spread.
      </p>
      {error && <ErrorBox error={error} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px]">
        <div>
          <CaseLegend>
            <span className="inline-flex items-center gap-1">
              <span className="h-3 w-3 rounded-full border-2 border-red-500 bg-red-100" />1 km around positive
              cases
            </span>
          </CaseLegend>
          <MapView
            className="h-[420px] lg:h-[560px]"
            cases={mapped}
            highlightCaseIds={fresh.map((c) => c.id)}
            circles={mapped
              .filter((c) => c.status === 'POSITIVE')
              .map((c) => ({ lat: c.lat!, lng: c.lng!, radius: 1000 }))}
            areas={
              shapes
                ? {
                    data: shapes,
                    fill: () => 'transparent',
                    label: (n) => n,
                    outlineOnly: true,
                    version: 'outline',
                  }
                : undefined
            }
            fitKey={shapes ? 'city' : 'loading'}
          />
          <Card className="mt-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={play} aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? <Pause /> : <Play />} {playing ? 'Pause' : 'Play'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Previous month"
                disabled={i <= 0}
                onClick={() => {
                  setPlaying(false);
                  setIdx(Math.max(0, i - 1));
                }}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Next month"
                disabled={i >= months.length - 1}
                onClick={() => {
                  setPlaying(false);
                  setIdx(Math.min(months.length - 1, i + 1));
                }}
              >
                <ChevronRight />
              </Button>
              <span className="ml-1 text-[16px] font-semibold text-slate-900" aria-live="polite">
                {fmtMonth(month)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={months.length - 1}
              value={i}
              onChange={(e) => {
                setPlaying(false);
                setIdx(Number(e.target.value));
              }}
              aria-label="Month"
              className="mt-3 w-full accent-brand-strong"
            />
            {/* New cases per month; the selected month is dark. */}
            <div className="mt-2 flex h-14 items-end gap-[3px]" aria-hidden>
              {perMonth.map((n, k) => (
                <button
                  key={months[k]}
                  type="button"
                  tabIndex={-1}
                  title={`${fmtMonth(months[k])}: ${n} new case(s)`}
                  onClick={() => {
                    setPlaying(false);
                    setIdx(k);
                  }}
                  className={cn(
                    'flex-1 rounded-t-sm',
                    k === i ? 'bg-brand-dark' : k < i ? 'bg-brand/60' : 'bg-slate-200',
                  )}
                  style={{ height: `${Math.max(6, (n / peak) * 100)}%` }}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[12px] text-slate-500">
              <span>{fmtMonth(months[0])}</span>
              <span>New cases per month</span>
              <span>{fmtMonth(months[months.length - 1])}</span>
            </div>
          </Card>
          <p className="mt-1 text-[12px] text-slate-400">
            Colours show each case&apos;s current status. A pulsing ring marks cases reported that month.
          </p>
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <StatCard label="New This Month" value={fresh.length} />
            <StatCard label="Active Cases" value={active.length} />
            <StatCard
              label="Positive (Active)"
              value={active.filter((c) => c.status === 'POSITIVE').length}
            />
            <StatCard label="Closed This Month" value={closedNow.length} />
          </div>
          <Card className="flex max-h-[360px] flex-col overflow-hidden">
            <CardHeader title={`Reported in ${fmtMonth(month)}`} />
            <ul className="flex-1 overflow-y-auto">
              {fresh.map((c) => (
                <li key={c.id} className="border-b border-slate-100 px-4 py-2.5 last:border-0">
                  <Link to={`/cases/${c.id}`} className="text-[15px] text-slate-900 hover:underline">
                    {c.code} · {c.disease}
                  </Link>
                  <div className="text-[13px] text-slate-500">
                    {c.farmName} · {c.barangay}
                    {!c.mapped && ' · not mapped'}
                  </div>
                </li>
              ))}
              {!fresh.length && <li className="p-4 text-sm text-slate-500">No new cases this month.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Map colours ---------------- */

function GREENS() {
  return ['#e5f5e0', '#c7e9c0', '#74c476', '#31a354', '#006d2c'];
}
const ZERO_FILL = '#e2e8f0';

/** Five equal classes from 1 to the highest value (0 is shown separately, in grey). */
function classBreaks(max: number) {
  if (max <= 0) return [];
  const step = Math.max(1, Math.ceil(max / 5));
  const out: [number, number][] = [];
  for (let lo = 1; lo <= max && out.length < 5; lo += step) out.push([lo, Math.min(max, lo + step - 1)]);
  return out;
}

/* ---------------- Farms to monitor (radius analysis) ---------------- */

/**
 * Farms & Zones (Disease Monitoring): choose a case and a radius to list the farms around it and
 * whether each was visited. The same view sets the case's monitoring zone (owners inside are
 * alerted), changes its radius, or lifts it; once a zone is set, each farm shows its alert.
 */
/** Follow-up of the farms in a monitoring zone: colours, labels and the list tabs. */
const FOLLOW_RING = { TO_VISIT: '#f59e0b', CLEAR: '#16a34a', SICK: '#dc2626' } as const;
const FOLLOW_LABEL = { TO_VISIT: 'To visit', CLEAR: 'Clear', SICK: 'Sick animals' } as const;
const FOLLOW_TABS = ['TO_VISIT', 'SICK', 'CLEAR', 'ALL'] as const;
type FollowTab = (typeof FOLLOW_TABS)[number];
const FOLLOW_TAB_LABEL: Record<FollowTab, string> = {
  TO_VISIT: 'To Visit',
  SICK: 'Sick',
  CLEAR: 'Clear',
  ALL: 'All',
};

export function FarmsAndZones() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { canEdit, isReviewer } = useAuth();
  const { data: cases } = useApi<CaseRow[]>('/api/cases?state=all');
  const { data: zones } = useApi<Zone[]>('/api/zones');
  const geocoded = (cases ?? []).filter((c) => c.mapped && !c.voided).sort((a, b) => b.id - a.id);
  const activeZones = (zones ?? []).filter((z) => z.status === 'ACTIVE');
  const zoneParam = Number(params.get('zone')) || null;
  const caseId =
    params.get('case') ??
    (zoneParam ? String((zones ?? []).find((z) => z.id === zoneParam)?.caseId ?? '') : '') ??
    '';
  const pickedCase =
    caseId ||
    String(
      activeZones[0]?.caseId ??
        (geocoded.find((c) => c.status === 'POSITIVE' && !c.closed) ?? geocoded[0])?.id ??
        '',
    );
  const zone = activeZones.find((z) => String(z.caseId) === pickedCase) ?? null;
  const [radiusPick, setRadiusPick] = useState<number | null>(Number(params.get('radius')) || null);
  const radius = radiusPick ?? zone?.radiusM ?? 1000;
  const [bq, setBq] = useState('');
  const [tab, setTab] = useState<FollowTab>((params.get('tab') as FollowTab) || 'TO_VISIT');
  const [visitFarm, setVisitFarm] = useState<number | null>(null);
  const [zoneDlg, setZoneDlg] = useState<null | 'new' | 'edit'>(null);
  const [lifting, setLifting] = useState(false);
  const { data, error, isLoading } = useApi<RadiusResult>(
    pickedCase ? `/api/radius?caseId=${pickedCase}&radius=${radius}` : null,
  );
  const { data: report } = useApi<ReportResult>(
    pickedCase ? `/api/reports/outbreak-area?caseId=${pickedCase}&radius=${radius}` : null,
  );
  const zoneDetail = useApi<Zone>(zone ? `/api/zones/${zone.id}` : null);
  const alerts = new Map((zoneDetail.data?.rows ?? []).map((r) => [r.farmId, r]));

  const setCase = (v: string) => {
    const p = new URLSearchParams(params);
    p.set('case', v);
    p.delete('zone');
    p.delete('radius');
    setParams(p, { replace: true });
    setRadiusPick(null);
  };
  const theCase = geocoded.find((c) => String(c.id) === pickedCase);
  const canZone = !!theCase && theCase.status === 'POSITIVE' && !theCase.closed;
  // The list is of farms to monitor: the ground-zero farm (where the case is) is left out.
  const groundZeroFarm = data?.farms.find((f) => f.role === 'Ground-zero farm');

  const t = data?.totals;
  const farmsOf = (k: FollowTab) =>
    (data?.farms ?? []).filter((f) => f.role !== 'Ground-zero farm' && (k === 'ALL' || f.followUp === k));
  const shown = farmsOf(tab).filter(
    (f) => !bq || `${f.name} ${f.ownerName} ${f.barangay}`.toLowerCase().includes(bq.toLowerCase()),
  );
  const pz = data?.zone ?? null;

  return (
    <div className="space-y-4">
      {/* The outbreak being followed: one card with the case, its zone and how far the follow-up is. */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className="block min-w-0">
            <span className="mb-1.5 block text-[13px] font-semibold text-slate-600">
              Outbreak (disease report)
            </span>
            <FilterSelect
              label="Ground-Zero Case"
              value={pickedCase}
              onChange={setCase}
              options={geocoded.map((c) => ({
                value: String(c.id),
                label: `${activeZones.some((z) => z.caseId === c.id) ? '● ' : ''}${c.code} · ${c.disease} · ${c.barangay} (${c.closed ? 'closed' : CASE_STATUS_LABELS[c.status]})`,
              }))}
            />
          </label>
          {!zone && (
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-semibold text-slate-600">Radius</span>
              <RadiusSelect value={radius} onChange={setRadiusPick} className="h-10 w-full sm:w-36" />
            </label>
          )}
        </div>

        {zone && pz && t ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700">
                  <Radar className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-slate-900">
                    {zone.code} · {formatRadius(zone.radiusM)} monitoring zone
                  </p>
                  <p className="text-[13px] text-slate-500">
                    Set {fmtDate(zone.createdAt)} · {zone.notified} owner(s) alerted, {zone.read} read
                  </p>
                </div>
              </div>
              {pz.ready ? <Badge tone="green">Ready to lift</Badge> : <Badge tone="red">Active</Badge>}
            </div>
            {/* Follow-up progress: one bar instead of four boxes. */}
            <div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                {t.clear > 0 && (
                  <span
                    className="bg-emerald-500"
                    style={{ width: `${(t.clear / Math.max(1, t.nearby)) * 100}%` }}
                  />
                )}
                {t.sick > 0 && (
                  <span
                    className="bg-red-500"
                    style={{ width: `${(t.sick / Math.max(1, t.nearby)) * 100}%` }}
                  />
                )}
                {t.notVisited > 0 && (
                  <span
                    className="bg-amber-400"
                    style={{ width: `${(t.notVisited / Math.max(1, t.nearby)) * 100}%` }}
                  />
                )}
              </div>
              <p className="mt-1.5 text-[14px] text-slate-700">
                <b>{t.nearby}</b> farm(s) to follow · <b className="text-amber-700">{t.notVisited}</b> to
                visit
                {t.overdue ? (
                  <span className="font-semibold text-red-700"> ({t.overdue} overdue)</span>
                ) : null}{' '}
                · <b className="text-emerald-700">{t.clear}</b> clear ·{' '}
                <b className="text-red-700">{t.sick}</b> sick
              </p>
              <p className="mt-0.5 text-[13px] text-slate-500">
                {t.notVisited
                  ? `Visit every farm by ${fmtDate(pz.visitBy)}. `
                  : 'Every farm has been checked. '}
                {pz.ready
                  ? `${pz.liftDays} days with no new sick farm or case: the zone can be lifted.`
                  : pz.daysLeft > 0
                    ? `Ready to lift on ${fmtDate(pz.readyOn)} (${pz.daysLeft} day${pz.daysLeft === 1 ? '' : 's'} left${t.notVisited ? ', once every farm is checked' : ''}).`
                    : `The ${pz.liftDays}-day waiting period ended on ${fmtDate(pz.readyOn)}: the zone can be lifted once every farm is checked.`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {isReviewer && (
                <Button variant={pz.ready ? 'default' : 'outline'} size="sm" onClick={() => setLifting(true)}>
                  {pz.ready ? 'Lift Zone Now' : 'Lift Zone'}
                </Button>
              )}
              {isReviewer && (
                <Button variant="outline" size="sm" onClick={() => setZoneDlg('edit')}>
                  <Pencil /> Change Zone
                </Button>
              )}
              {theCase && (
                <Button variant="ghost" size="sm" asChild>
                  <Link to={`/cases/${theCase.id}`}>Open {theCase.code}</Link>
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate(`/reports?tab=outbreak&case=${pickedCase}&radius=${radius}`)}
              >
                <FileText /> Report
              </Button>
            </div>
          </div>
        ) : (
          theCase && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] text-slate-500">
                {canZone
                  ? 'Confirmed positive but no monitoring zone yet (it is set by itself once the case has a map location).'
                  : 'A monitoring zone is set by itself when the laboratory confirms the case positive.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {canZone && isReviewer && (
                  <Button size="sm" onClick={() => setZoneDlg('new')}>
                    <Radar /> Set Monitoring Zone
                  </Button>
                )}
                <Button variant="ghost" size="sm" asChild>
                  <Link to={`/cases/${theCase.id}`}>Open {theCase.code}</Link>
                </Button>
              </div>
            </div>
          )
        )}
        {data && (data.atRisk?.length || data.excluded > 0) ? (
          <p className="mt-3 border-t border-slate-100 pt-3 text-[13px] text-slate-500">
            {data.atRisk?.length
              ? `${data.case.disease} affects ${data.atRisk.join(', ')}: only farms raising them are listed. `
              : ''}
            {data.excluded > 0 && (
              <>
                {data.excluded} farm(s) have no map location —{' '}
                <Link to="/farms?location=unmapped" className="font-medium text-brand-dark underline">
                  set them
                </Link>
                .
              </>
            )}
          </p>
        ) : null}
      </Card>

      {error && <ErrorBox error={error} />}
      {data && t && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="relative order-2 xl:order-1">
            <MapView
              className="h-[340px] xl:h-[620px]"
              farms={data.farms
                .filter((f) => f.role !== 'Ground-zero farm')
                .map((f) => ({ ...f, inRadius: true, ring: FOLLOW_RING[f.followUp ?? 'TO_VISIT'] }))}
              groundZero={data.center}
              circles={data.center ? [{ ...data.center, radius: data.radius }] : []}
              focusCircle={data.center ? { ...data.center, radius: data.radius } : undefined}
              fitKey={`${caseId}-${radius}`}
            />
            <div className="pointer-events-none absolute bottom-2 left-2 z-[500] flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-white/95 px-2.5 py-1.5 text-[12px] text-slate-700 shadow">
              {(Object.keys(FOLLOW_RING) as (keyof typeof FOLLOW_RING)[]).map((k) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span
                    className="h-2.5 w-2.5 rounded-full border-[3px] bg-white"
                    style={{ borderColor: FOLLOW_RING[k] }}
                  />
                  {FOLLOW_LABEL[k]}
                </span>
              ))}
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Ground zero
              </span>
            </div>
          </div>

          <Card className="order-1 overflow-hidden xl:order-2">
            <div
              className="flex gap-1 overflow-x-auto border-b border-slate-100 p-2"
              role="tablist"
              aria-label="Farms to follow"
            >
              {FOLLOW_TABS.map((k) => {
                const n = farmsOf(k).length;
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[14px] font-medium transition-colors',
                      tab === k ? 'bg-brand-strong text-white' : 'text-slate-600 hover:bg-slate-100',
                    )}
                  >
                    {FOLLOW_TAB_LABEL[k]}
                    <span
                      className={cn(
                        'rounded-full px-1.5 text-[12px] tabular-nums',
                        tab === k ? 'bg-white/20' : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      {n}
                    </span>
                  </button>
                );
              })}
            </div>
            {farmsOf('ALL').length > 8 && (
              <div className="border-b border-slate-100 p-2">
                <Input
                  value={bq}
                  onChange={(e) => setBq(e.target.value)}
                  placeholder="Search farm, owner or barangay"
                  aria-label="Search farms within radius"
                />
              </div>
            )}
            {groundZeroFarm && (
              <p className="border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[13px] text-slate-600">
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-red-600 align-middle" />
                Ground zero: <b className="font-medium">
                  {groundZeroFarm.name}
                </b> · {groundZeroFarm.ownerName}
              </p>
            )}
            {shown.length === 0 ? (
              <p className="px-4 py-8 text-center text-[14px] text-slate-500">
                {tab === 'TO_VISIT'
                  ? 'No farm left to visit.'
                  : tab === 'SICK'
                    ? 'No sick animals found.'
                    : tab === 'CLEAR'
                      ? 'No farm checked yet.'
                      : `No farm raising ${data.atRisk?.join(', ') || 'livestock'} within ${formatRadius(data.radius)}.`}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {[...shown]
                  .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.distance - b.distance)
                  .map((f) => {
                    const a = alerts.get(f.id);
                    const st = f.followUp ?? 'TO_VISIT';
                    return (
                      <li key={f.id} className="flex items-start gap-3 px-4 py-3.5">
                        <span
                          className="mt-1.5 h-3 w-3 shrink-0 rounded-full border-[3px] bg-white"
                          style={{ borderColor: FOLLOW_RING[st] }}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              to={`/farms/${f.id}`}
                              className="min-w-0 truncate text-[15px] font-semibold text-slate-900 hover:underline"
                            >
                              {f.name}
                            </Link>
                            <span className="shrink-0 text-[13px] tabular-nums text-slate-500">
                              {formatRadius(f.distance)}
                            </span>
                          </div>
                          <p className="truncate text-[13.5px] text-slate-500">
                            {f.ownerName}
                            {f.ownerContact && (
                              <>
                                {' · '}
                                <a href={`tel:${f.ownerContact}`} className="text-brand-dark hover:underline">
                                  {f.ownerContact}
                                </a>
                              </>
                            )}
                            {' · '}
                            {f.barangay}
                          </p>
                          <p className="mt-1 text-[13px]">
                            {st === 'TO_VISIT' ? (
                              <span className={f.overdue ? 'font-semibold text-red-700' : 'text-amber-700'}>
                                {f.visitBy
                                  ? `${f.overdue ? 'Overdue — ' : ''}Visit by ${fmtDate(f.visitBy)}`
                                  : 'Not visited yet'}
                              </span>
                            ) : (
                              <span
                                className={st === 'SICK' ? 'font-semibold text-red-700' : 'text-emerald-700'}
                              >
                                {st === 'SICK' ? 'Sick animals' : 'Clear'} ·{' '}
                                {f.checkedBy === 'OWNER' ? 'owner answered' : 'visited'}{' '}
                                {f.checkedAt ? fmtDate(f.checkedAt) : ''}
                                {st === 'SICK' && ' · a suspected case was opened'}
                              </span>
                            )}
                            <span className="text-slate-400"> · </span>
                            <span className="text-slate-500">
                              {f.species.map((x) => `${x.count} ${x.species}`).join(', ')}
                            </span>
                            {a && !a.hasApp && (
                              <>
                                <span className="text-slate-400"> · </span>
                                <span className="text-amber-700">no app: call or visit</span>
                              </>
                            )}
                          </p>
                        </div>
                        {canEdit && st !== 'SICK' && (
                          <Button
                            size="sm"
                            variant={st === 'TO_VISIT' ? 'default' : 'outline'}
                            className="shrink-0"
                            onClick={() => setVisitFarm(f.id)}
                          >
                            <ClipboardCheck /> <span className="hidden sm:inline">Record</span> Visit
                          </Button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            )}
            <div className="flex items-center justify-end border-t border-slate-100 px-3 py-2">
              <ExportButtons report={report} print={false} />
            </div>
          </Card>
        </div>
      )}
      {!isLoading && !geocoded.length && (
        <p className="mt-4 text-sm text-slate-500">No disease reports with a map location yet.</p>
      )}
      {visitFarm && (
        <FarmVisitLauncher
          open
          onOpenChange={(o) => !o && setVisitFarm(null)}
          farmId={visitFarm}
          defaultPurpose="MONITORING"
          defaultCaseId={Number(pickedCase)}
        />
      )}
      {zoneDlg && (
        <ZoneDialog
          zone={zoneDlg === 'edit' ? zone : null}
          caseId={theCase?.id}
          caseLabel={theCase ? `${theCase.code} (${theCase.disease}, ${theCase.barangay})` : ''}
          radius={radius}
          onClose={() => (setZoneDlg(null), setRadiusPick(null))}
        />
      )}
      <LiftZoneDialog zone={lifting ? zone : null} onClose={() => setLifting(false)} />
    </div>
  );
}

export { caseMarkerKind };
