import {
  ArrowRight,
  ClipboardCheck,
  FileWarning,
  Home,
  MessageSquare,
  PawPrint,
  Search,
  Syringe,
  TrendingUp,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { Badge, Button, Card, CardHeader } from '@/components/ui';
import { MyTasksCard } from '@/components/insights';
import { PageHeader } from '@/components/page';

export interface TodoItem {
  kind: 'owner' | 'farm' | 'population' | 'report' | 'service' | 'claim' | 'missing' | 'message';
  id: number;
  title: string;
  sub: string;
  action: string;
  link: string;
  since: string;
  urgent?: boolean;
}

const KIND: Record<TodoItem['kind'], { label: string; icon: LucideIcon }> = {
  service: { label: 'Service Requests', icon: Syringe },
  report: { label: 'Disease Reports', icon: FileWarning },
  owner: { label: 'New Owners', icon: UserPlus },
  farm: { label: 'New Farms', icon: Home },
  population: { label: 'Head Counts', icon: TrendingUp },
  claim: { label: 'Animals from the App', icon: PawPrint },
  missing: { label: 'Missing Animals', icon: Search },
  message: { label: 'Messages', icon: MessageSquare },
};
const ORDER = Object.keys(KIND) as TodoItem['kind'][];

/** "Today", "1 day", "5 days" since it was sent. */
function waited(since: string) {
  const days = Math.floor((Date.now() - new Date(since).getTime()) / 86_400_000);
  return days <= 0 ? 'Today' : `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * Everything owners sent that waits for the office, in one list, oldest first (sick animals with
 * deaths on top). Each row says who sent what and has one button that opens it where it is handled.
 */
export function OwnerTodoCard({ limit }: { limit?: number }) {
  const navigate = useNavigate();
  const { canEdit } = useAuth();
  const { data } = useApi<TodoItem[]>('/api/review/todo', { refetchInterval: 60_000 });
  const [kind, setKind] = useState<TodoItem['kind'] | ''>('');
  const all = data ?? [];
  const kinds = ORDER.filter((k) => all.some((x) => x.kind === k));
  const list = kind ? all.filter((x) => x.kind === kind) : all;
  const shown = limit ? list.slice(0, limit) : list;
  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-brand-strong" /> Waiting for You
            {data && <Badge tone={all.length ? 'red' : 'green'}>{all.length}</Badge>}
          </span>
        }
        actions={
          limit && all.length > limit ? (
            <Link to="/todo" className="text-[14px] font-medium text-brand-strong underline">
              See all {all.length}
            </Link>
          ) : undefined
        }
      />
      <p className="px-4 pt-2 text-[14px] text-slate-600">
        What owners sent from the app. The oldest is first. Select the button to open it.
      </p>
      {!limit && kinds.length > 1 && (
        <div className="flex flex-wrap gap-1.5 px-4 pt-2.5" role="group" aria-label="Show only">
          <KindChip active={!kind} onClick={() => setKind('')}>
            All <span className="opacity-70">{all.length}</span>
          </KindChip>
          {kinds.map((k) => (
            <KindChip key={k} active={kind === k} onClick={() => setKind(kind === k ? '' : k)}>
              {KIND[k].label} <span className="opacity-70">{all.filter((x) => x.kind === k).length}</span>
            </KindChip>
          ))}
        </div>
      )}
      <ul className="mt-2 divide-y divide-slate-100">
        {data && !all.length && (
          <li className="px-4 py-6 text-center text-[15px] text-slate-500">
            All done. Nothing from owners is waiting.
          </li>
        )}
        {shown.map((t) => {
          const Icon = KIND[t.kind].icon;
          return (
            <li key={`${t.kind}-${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className={cn(
                    'mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full',
                    t.urgent ? 'bg-red-50 text-red-600' : 'bg-brand-light text-brand-strong',
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15.5px] font-semibold text-slate-900">{t.title}</p>
                  <p className="text-[14px] text-slate-600">{t.sub}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
                    Waiting: {waited(t.since)}
                    {t.urgent && <Badge tone="red">Animals died</Badge>}
                  </p>
                </div>
              </div>
              <Button
                className="shrink-0"
                variant={t.urgent ? 'default' : 'outline'}
                onClick={() => navigate(t.link)}
              >
                {canEdit ? t.action : 'View'} <ArrowRight />
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function KindChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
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

/** The To Do page: what owners sent, then the office's own follow-ups. */
export default function TodoPage() {
  return (
    <div>
      <PageHeader
        title="To Do"
        subtitle="Start here each day. First what owners sent, then the office's own follow-ups."
        back={false}
      />
      <OwnerTodoCard />
      <div className="mt-4">
        <MyTasksCard />
      </div>
    </div>
  );
}
