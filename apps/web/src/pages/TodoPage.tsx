import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtDate } from '@livestock/shared';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { Badge, Button, Card } from '@/components/ui';
import { Loading, PageHeader } from '@/components/page';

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
  const [group, setGroup] = useState('');
  const all = data ?? [];
  const groups = [
    ...GROUPS.filter((g) => all.some((x) => x.group === g)),
    ...[...new Set(all.map((x) => x.group))].filter((g) => !GROUPS.includes(g)),
  ];
  const list = group ? all.filter((x) => x.group === group) : all;
  const late = all.filter((x) => x.overdue || x.urgent).length;
  return (
    <div>
      <PageHeader
        title="To Do"
        subtitle="Everything that needs the office, in one list. Overdue and urgent first. Select the button to do it."
        back={false}
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          <ClipboardCheck className="h-5 w-5 text-brand-strong" />
          <span className="text-[16px] font-semibold text-slate-900">{all.length} to do</span>
          {late > 0 && <Badge tone="red">{late} overdue or urgent</Badge>}
        </div>
        {groups.length > 1 && (
          <div className="flex flex-wrap gap-1.5 px-4 pt-3" role="group" aria-label="Show only">
            <Chip active={!group} onClick={() => setGroup('')}>
              All <span className="opacity-70">{all.length}</span>
            </Chip>
            {groups.map((g) => (
              <Chip key={g} active={group === g} onClick={() => setGroup(group === g ? '' : g)}>
                {g} <span className="opacity-70">{all.filter((x) => x.group === g).length}</span>
              </Chip>
            ))}
          </div>
        )}
        {isLoading && <Loading />}
        <ul className="mt-2 divide-y divide-slate-100">
          {data && !list.length && (
            <li className="flex items-center justify-center gap-2 px-4 py-8 text-[15px] text-slate-500">
              <CheckCircle2 className="h-5 w-5 text-brand-strong" /> All done. Nothing is waiting.
            </li>
          )}
          {list.map((t) => (
            <li key={t.key} className="flex items-center justify-between gap-3 px-4 py-3">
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
                className="shrink-0"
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

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1 text-[14px]',
        active
          ? 'border-brand-strong bg-brand-strong text-white'
          : 'border-slate-200 text-slate-700 hover:bg-slate-50',
      )}
    >
      {children}
    </button>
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
