import {
  AlertTriangle,
  Boxes,
  FlaskConical,
  House,
  MapPin,
  Nfc,
  PawPrint,
  ShieldAlert,
  Syringe,
  Users,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BARANGAYS,
  CASE_STATUSES,
  CASE_STATUS_LABELS,
  SPECIES,
  fmtDateTime,
  fmtNumber,
  type CaseStatus,
} from '@livestock/shared';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { casesLink, populationLink, qs, servicesLink } from '@/lib/utils';
import {
  BarangayBars,
  CasesLine,
  ChartCard,
  CoverageBars,
  DiseaseBars,
  FarmTypeDonut,
  ServiceTrendBars,
  SpeciesDonut,
  TrendBars,
} from '@/components/charts';
import type { MonthlyReportData } from '@/lib/print';
const LivestockMapView = lazy(() => import('./GisPages').then((m) => ({ default: m.LivestockMapView })));
import { ErrorBox, FilterSelect, Loading, MoreFilters, PageHeader, StatCard } from '@/components/page';
import { CompareKpis, DataQualityCard, HotspotBanner, TargetsCard, WelcomeCard } from '@/components/insights';
import { TodoReminder } from './TodoPage';
import { Button, Card, CardHeader } from '@/components/ui';
import type { Overview } from './types';

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [barangay, setBarangay] = useState('');
  const [species, setSpecies] = useState('');
  const [caseStatus, setCaseStatus] = useState('');
  const { data, isLoading, error } = useApi<Overview>(
    `/api/dashboard${qs({ barangay, species, caseStatus })}`,
  );
  // This month's field work (deworming, check-ups, visits) for the cards and the trend graph.
  const { data: month } = useApi<MonthlyReportData>(`/api/monthly-summary${qs({ barangay })}`);
  const dewormed = month?.services.find((s) => s.type === 'DEWORMING');
  const supplies =
    useApi<{ status: string; expiringSoonQty: number; expiredQty: number }[]>('/api/supplies').data;
  const chips = useApi<{ percentChipped: number; chipped: number; animals: number }>(
    '/api/chips/summary',
  ).data;

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good day' : 'Good evening';
  const firstName =
    user?.name
      .replace(/^Dr\.\s*/, 'Dr. ')
      .split(' ')
      .slice(0, 2)
      .join(' ') ?? '';

  return (
    <div>
      <PageHeader
        title={`${greet}, ${firstName}`}
        subtitle="Livestock registry, disease surveillance, deworming and field visits across Naga City."
        actions={
          <>
            <FilterSelect
              label="Barangay"
              value={barangay}
              onChange={setBarangay}
              options={BARANGAYS}
              all="All barangays"
              className="w-full sm:w-48"
            />
            <MoreFilters
              active={[species, caseStatus].filter(Boolean).length}
              onClear={() => (setSpecies(''), setCaseStatus(''))}
              align="right"
            >
              <FilterSelect
                label="Species"
                value={species}
                onChange={setSpecies}
                options={SPECIES}
                all="All species"
              />
              <FilterSelect
                label="Case Status"
                value={caseStatus}
                onChange={setCaseStatus}
                options={CASE_STATUSES.map((s) => ({ value: s, label: CASE_STATUS_LABELS[s] }))}
                all="All case statuses"
              />
            </MoreFilters>
          </>
        }
      />
      {error ? (
        <ErrorBox error={error} />
      ) : isLoading || !data ? (
        <Loading />
      ) : (
        <>
          <WelcomeCard />
          <HotspotBanner />
          <TodoReminder />
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5">
            {/* Each box opens the records behind its number (with the barangay chosen above). */}
            <StatCard
              label="Livestock Owners"
              value={fmtNumber(data.stats.owners)}
              icon={Users}
              to={`/owners${qs({ barangay })}`}
            />
            <StatCard
              label="Farms in the Masterlist"
              value={fmtNumber(data.stats.farms)}
              sub={`${data.stats.outdatedFarms} head counts out of date`}
              icon={House}
              to={`/farms${qs({ barangay })}`}
            />
            <StatCard
              label="Total Livestock"
              value={fmtNumber(data.stats.livestock)}
              sub={`${data.stats.verifiedPct}% of farms counted this month`}
              icon={PawPrint}
              to={`/population${qs({ barangay, species })}`}
            />
            <StatCard
              label="Animals with RFID Chip"
              value={chips ? `${chips.percentChipped}%` : '—'}
              sub={
                chips
                  ? `${fmtNumber(chips.chipped)} of ${fmtNumber(chips.animals)} tagged animals`
                  : undefined
              }
              icon={Nfc}
              tone="blue"
              to="/animals"
            />
            <StatCard
              label="Suspected (Open Reports)"
              value={data.stats.suspected}
              icon={AlertTriangle}
              tone="orange"
              to={`/cases${qs({ barangay, status: 'SUSPECTED' })}`}
            />
            <StatCard
              label="Awaiting Lab Result"
              value={data.stats.inLab}
              icon={FlaskConical}
              tone="blue"
              to="/laboratory"
            />
            <StatCard
              label="Confirmed Positive"
              value={data.stats.positive}
              icon={ShieldAlert}
              tone="red"
              to={`/cases${qs({ barangay, status: 'POSITIVE' })}`}
            />
            <StatCard
              label="Heads Dewormed This Month"
              value={fmtNumber(dewormed?.head ?? 0)}
              sub={`${dewormed?.farms ?? 0} farm(s)`}
              icon={Syringe}
              tone="blue"
              to="/services?type=DEWORMING"
            />
            <StatCard
              label="Supplies to Reorder"
              value={supplies ? supplies.filter((x) => x.status !== 'OK').length : '—'}
              sub={
                supplies
                  ? `${supplies.filter((x) => x.expiringSoonQty > 0 || x.expiredQty > 0).length} item(s) expired or expiring`
                  : undefined
              }
              icon={Boxes}
              tone="orange"
              to="/supplies"
            />
            <StatCard
              label="Field Visits This Month"
              to="/services?type=VISIT"
              value={month?.visits.total ?? 0}
              sub={`${month?.visits.farms ?? 0} farm(s) visited`}
              icon={MapPin}
            />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader
                title="Livestock Map"
                actions={
                  <Button variant="outline" size="xs" asChild>
                    <Link to="/gis-map">Open Livestock Map</Link>
                  </Button>
                }
              />
              <div className="p-4">
                {/* The same map as the Livestock Map page. */}
                <Suspense fallback={<div className="h-[300px] rounded-lg bg-slate-100 sm:h-[380px]" />}>
                  <LivestockMapView
                    barangay={barangay}
                    species={species}
                    className="h-[300px] sm:h-[380px]"
                  />
                </Suspense>
              </div>
            </Card>
            <Card>
              <CardHeader title="Recent Activity" />
              <ul className="space-y-3.5 px-4 py-4">
                {data.recent.length === 0 && <li className="text-sm text-slate-500">No recent activity.</li>}
                {data.recent.map((r) => (
                  <li key={r.id} className="flex gap-3">
                    <span
                      className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${/POSITIVE/.test(r.summary) ? 'bg-red-600' : 'bg-orange-500'}`}
                    />
                    <div>
                      <Link
                        to={`/cases/${r.entityId}`}
                        className="text-[15px] text-slate-900 hover:underline"
                      >
                        {r.summary}
                      </Link>
                      <div className="text-[13px] text-slate-400">
                        {fmtDateTime(r.at)} · {r.byName ?? 'System'}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {/* From the old Analytics page: this period against the one before, targets and record gaps. */}
          <div className="mt-4">
            <CompareKpis barangay={barangay} species={species} months="6" />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <TargetsCard />
            <DataQualityCard barangay={barangay} />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            <ChartCard title="Livestock by Species" clickable>
              <SpeciesDonut
                data={data.bySpecies}
                onSelect={(r) => navigate(populationLink({ species: r.species, barangay }))}
              />
            </ChartCard>
            <ChartCard
              title="Monthly Population Trend"
              note="Carried-forward values are not field-verified for that month."
            >
              <TrendBars data={data.trend} />
            </ChartCard>
            <ChartCard title="Disease Reports per Month" clickable>
              <CasesLine
                data={data.casesPerMonth}
                onSelect={(r) => navigate(casesLink({ month: r.month, barangay, state: 'all' }))}
              />
            </ChartCard>
            <ChartCard title="Population by Barangay" clickable>
              <BarangayBars
                data={data.byBarangay}
                onSelect={(r) => navigate(populationLink({ barangay: r.barangay, species }))}
              />
            </ChartCard>
            <ChartCard title="Deworming, Check-Ups and Field Visits" clickable>
              {month ? (
                <ServiceTrendBars
                  data={month.trend}
                  onSelect={(r) => navigate(servicesLink({ month: r.month, barangay }))}
                />
              ) : (
                <Loading />
              )}
            </ChartCard>
            {/* From the old Analytics page */}
            <ChartCard
              clickable
              title="Vaccination Coverage by Species"
              note="Estimated coverage is based on aggregate events; exact applies to tagged animals only."
            >
              <CoverageBars
                data={data.coverage}
                onSelect={(r) =>
                  navigate(servicesLink({ type: 'VACCINATION', species: r.species, barangay }))
                }
              />
            </ChartCard>
            <ChartCard title="Cases by Suspected Disease" clickable>
              <DiseaseBars
                data={data.casesByDisease}
                onSelect={(r) => navigate(casesLink({ disease: r.disease, barangay, state: 'all' }))}
              />
            </ChartCard>
            <ChartCard title="Farms by Livestock Raised" clickable>
              <FarmTypeDonut
                data={data.farmsByRaised}
                onSelect={(r) => navigate(`/farms${qs({ raised: r.type, barangay })}`)}
              />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

export type { CaseStatus };
