import { AlertOctagon, ArrowRight, CalendarClock, Lightbulb } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { ErrorBox, Loading, PageHeader, StatCard } from '@/components/page';
import { Badge, Card, EmptyState, type Tone } from '@/components/ui';

interface Decision {
  level: 'urgent' | 'soon' | 'plan';
  area: string;
  title: string;
  why: string;
  action: string;
  href: string;
}
const LEVEL: Record<Decision['level'], { label: string; tone: Tone }> = {
  urgent: { label: 'Act now', tone: 'red' },
  soon: { label: 'This week', tone: 'amber' },
  plan: { label: 'Plan ahead', tone: 'blue' },
};

/**
 * Decision Support: what the records say needs a decision, most urgent first — each with the reason
 * and the page where it is done.
 */
export function DecisionPage() {
  const { data, isLoading, error } = useApi<Decision[]>('/api/insights/decisions');
  const [level, setLevel] = useState<'' | Decision['level']>('');
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !data) return <Loading />;
  const n = (l: Decision['level']) => data.filter((d) => d.level === l).length;
  const rows = data.filter((d) => !level || d.level === level);
  return (
    <div>
      <PageHeader
        title="Decision Support"
        subtitle="Read from the records each time this page opens: disease, vaccination, supplies, staff, chipping and missing animals."
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatCard
          label="Act Now"
          value={n('urgent')}
          icon={AlertOctagon}
          tone="red"
          onClick={() => setLevel(level === 'urgent' ? '' : 'urgent')}
          active={level === 'urgent'}
        />
        <StatCard
          label="This Week"
          value={n('soon')}
          icon={CalendarClock}
          tone="orange"
          onClick={() => setLevel(level === 'soon' ? '' : 'soon')}
          active={level === 'soon'}
        />
        <StatCard
          label="Plan Ahead"
          value={n('plan')}
          icon={Lightbulb}
          tone="blue"
          onClick={() => setLevel(level === 'plan' ? '' : 'plan')}
          active={level === 'plan'}
        />
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState>Nothing needs a decision right now.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((d, i) => (
              <li key={i}>
                <Link to={d.href} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50">
                  <span
                    className={cn(
                      'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
                      d.level === 'urgent'
                        ? 'bg-red-500'
                        : d.level === 'soon'
                          ? 'bg-amber-500'
                          : 'bg-sky-500',
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <b className="text-[15px] text-slate-900">{d.title}</b>
                      <Badge tone={LEVEL[d.level].tone}>{LEVEL[d.level].label}</Badge>
                      <span className="text-[12.5px] text-slate-500">{d.area}</span>
                    </span>
                    <span className="block text-[13.5px] text-slate-600">{d.why}</span>
                    <span className="mt-0.5 block text-[13.5px] font-medium text-brand-strong">
                      → {d.action}
                    </span>
                  </span>
                  <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
