import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Printer, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BARANGAYS, fmtDate, type ReportResult } from '@livestock/shared';
import { useLetterhead } from '@/components/ExportButtons';
import { printReport } from '@/lib/export';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { Badge, Button, Card, Input } from '@/components/ui';
import { FilterSelect, Loading, MoreFilters, PageHeader } from '@/components/page';

export interface TodoItem {
  key: string;
  group: string;
  title: string;
  sub: string;
  action: string;
  link: string;
  date: string | null;
  dateKind: 'waited' | 'due';
  overdue?: boolean;
  urgent?: boolean;
  counts: boolean;
}

/** The chips, in this order; any other group follows. */
const GROUPS = [
  'From Owners',
  'Visits and Drives to Close',
  'Monitoring Zones',
  'Field visits',
  'Lab results',
  'Response measures',
  'Case locations',
  'Deworming & vaccinations due',
  'Head counts',
  'Farm locations',
  'Missing Animals',
  'Supplies and Chips',
];

/** "Waiting: 3 days" for things sent; "Due Dec 15" for follow-ups. */
function when(t: TodoItem) {
  if (!t.date) return null;
  if (t.dateKind === 'waited') {
    const days = Math.floor((Date.now() - new Date(t.date).getTime()) / 86_400_000);
    return `Waiting: ${days <= 0 ? 'today' : `${days} day${days === 1 ? '' : 's'}`}`;
  }
  return `Due ${fmtDate(t.date.slice(0, 10))}`;
}

/**
 * The one To Do list: what owners sent, visits and drives to close, and the office's own
 * follow-ups. Urgent and overdue first. Each row has one button that opens it where it is done.
 */
export default function TodoPage() {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const { data, isLoading } = useApi<TodoItem[]>('/api/review/todo', { refetchInterval: 60_000 });
  const lh = useLetterhead();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [barangay, setBarangay] = useState('');
  const [show, setShow] = useState('');
  const all = data ?? [];
  const groups = [
    ...GROUPS.filter((g) => all.some((x) => x.group === g)),
    ...[...new Set(all.map((x) => x.group))].filter((g) => !GROUPS.includes(g)),
  ];
  const words = q.trim().toLowerCase();
  const list = all.filter((x) => {
    const text = `${x.title} ${x.sub} ${x.group}`.toLowerCase();
    if (group && x.group !== group) return false;
    if (barangay && !text.includes(barangay.toLowerCase())) return false;
    if (show === 'late' && !(x.overdue || x.urgent)) return false;
    if (show === 'notdue' && (x.overdue || x.urgent)) return false;
    return !words || text.includes(words);
  });
  const late = all.filter((x) => x.overdue || x.urgent).length;
  // The number on the menu: things waiting on the office now (the rest are not due yet).
  const now = all.filter((x) => x.counts).length;
  // Print what is on screen.
  const print = () =>
    printReport(
      {
        id: 'to-do',
        title: 'To Do',
        subtitle: [group || 'All types', barangay, show === 'late' ? 'Overdue or urgent only' : '']
          .filter(Boolean)
          .join(' · '),
        columns: [
          { key: 'what', label: 'What to Do' },
          { key: 'details', label: 'Details' },
          { key: 'type', label: 'Type' },
          { key: 'when', label: 'Waiting / Due' },
          { key: 'flag', label: '' },
        ],
        rows: list.map((t) => ({
          what: t.title,
          details: t.sub,
          type: t.group,
          when: when(t) ?? '',
          flag: t.urgent ? 'Urgent' : t.overdue ? 'Overdue' : '',
        })),
        summary: [
          { label: 'To do', value: list.length },
          { label: 'Overdue or urgent', value: list.filter((t) => t.overdue || t.urgent).length },
        ],
      } as ReportResult,
      lh,
    );
  return (
    <div>
      <PageHeader
        title="To Do"
        subtitle="Everything that needs the office, in one list. Overdue and urgent first. Select the button to do it."
        back={false}
      />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search owner, farm, barangay, case..."
            aria-label="Search the To Do list"
            className="pl-9"
          />
        </div>
        <FilterSelect
          label="Type"
          value={group}
          onChange={setGroup}
          options={groups.map((g) => ({
            value: g,
            label: `${g} (${all.filter((x) => x.group === g).length})`,
          }))}
          all={`All types (${all.length})`}
          className="w-[calc(50%-4px)] sm:w-64"
        />
        <MoreFilters
          active={[barangay, show].filter(Boolean).length}
          onClear={() => {
            setBarangay('');
            setShow('');
          }}
        >
          <FilterSelect
            label="Show"
            value={show}
            onChange={setShow}
            options={[
              { value: 'late', label: 'Overdue or urgent only' },
              { value: 'notdue', label: 'Not due yet' },
            ]}
            all="Everything"
          />
          <FilterSelect
            label="Barangay"
            value={barangay}
            onChange={setBarangay}
            options={BARANGAYS}
            all="All barangays"
          />
        </MoreFilters>
        <Button variant="outline" className="sm:ml-auto" onClick={print} disabled={!list.length}>
          <Printer /> Print
        </Button>
      </Card>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          <ClipboardCheck className="h-5 w-5 text-brand-strong" />
          <span className="text-[16px] font-semibold text-slate-900">
            {list.length === all.length ? `${all.length} to do` : `${list.length} of ${all.length} to do`}
          </span>
          {late > 0 && <Badge tone="red">{late} overdue or urgent</Badge>}
          {now > 0 && now < all.length && (
            <span className="text-[13.5px] text-slate-500">
              {now} waiting now (the number on the menu) · {all.length - now} not due yet
            </span>
          )}
        </div>
        {isLoading && <Loading />}
        <ul className="mt-2 divide-y divide-slate-100">
          {data && !list.length && (
            <li className="flex items-center justify-center gap-2 px-4 py-8 text-[15px] text-slate-500">
              <CheckCircle2 className="h-5 w-5 text-brand-strong" />{' '}
              {all.length ? 'Nothing matches these filters.' : 'All done. Nothing is waiting.'}
            </li>
          )}
          {list.map((t) => (
            <li
              key={t.key}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
            >
              <div className="min-w-0">
                <p className="text-[15.5px] font-semibold text-slate-900">{t.title}</p>
                {t.sub && <p className="text-[14px] text-slate-600">{t.sub}</p>}
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
                  <span className="rounded bg-slate-100 px-1.5 py-px text-slate-600">{t.group}</span>
                  {when(t)}
                  {t.urgent && <Badge tone="red">Urgent</Badge>}
                  {!t.urgent && t.overdue && <Badge tone="red">Overdue</Badge>}
                </p>
              </div>
              <Button
                className="w-full shrink-0 sm:w-auto"
                variant={t.urgent || t.overdue ? 'default' : 'outline'}
                onClick={() => navigate(t.link)}
              >
                {canEdit ? t.action : 'View'} <ArrowRight />
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** One line on the Dashboard: how much is waiting, with a link to the To Do list. */
export function TodoReminder() {
  const counts = useApi<{ todo?: number; todoOverdue?: number }>('/api/review/summary', {
    refetchInterval: 60_000,
  }).data;
  const n = counts?.todo ?? 0;
  if (!counts) return null;
  const late = counts.todoOverdue ?? 0;
  return (
    <Link
      to="/todo"
      className={cn(
        'mb-4 flex items-center gap-3 rounded-xl border px-4 py-3 text-[15px] hover:shadow-sm',
        late ? 'border-red-200 bg-red-50 text-red-900' : 'border-slate-200 bg-white text-slate-800',
      )}
    >
      {late ? (
        <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
      ) : (
        <ClipboardCheck className="h-5 w-5 shrink-0 text-brand-strong" />
      )}
      <span className="flex-1">
        {n ? (
          <>
            You have <b>{n}</b> thing{n === 1 ? '' : 's'} waiting{late ? ` (${late} overdue or urgent)` : ''}.
          </>
        ) : (
          'Nothing is waiting. All done.'
        )}
      </span>
      <span className="inline-flex items-center gap-1 font-semibold">
        Open To Do <ArrowRight className="h-4 w-4" />
      </span>
    </Link>
  );
}
