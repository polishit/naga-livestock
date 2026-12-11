import type { LucideIcon } from 'lucide-react';
import { FlaskConical, FileWarning, History, Map as MapIcon, ArrowRightLeft, Tag } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';

interface PageTab {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Other addresses that belong to this tab */
  also?: string[];
}

/**
 * Big tabs at the top of a page made of several screens (each tab is its own address, so links,
 * the back button and bookmarks keep working). The inner tabs of a screen stay underneath.
 */
export function PageTabs({ tabs, label }: { tabs: PageTab[]; label: string }) {
  const { pathname } = useLocation();
  const on = (t: PageTab) =>
    [t.to, ...(t.also ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`));
  return (
    <nav aria-label={`${label} pages`} className="-mx-4 mb-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <div className="inline-flex min-w-max gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            aria-current={on(t) ? 'page' : undefined}
            className={cn(
              'inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg px-4 text-[15px] font-medium transition-colors',
              on(t)
                ? 'bg-brand-strong text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
            )}
          >
            <t.icon className="h-[18px] w-[18px]" />
            {t.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** Disease: the cases, the map and monitoring zones, and the laboratory, as one page. */
export function DiseaseTabs() {
  return (
    <PageTabs
      label="Disease"
      tabs={[
        { to: '/cases', label: 'Cases', icon: FileWarning },
        { to: '/disease-monitoring', label: 'Map & Zones', icon: MapIcon },
        { to: '/laboratory', label: 'Laboratory', icon: FlaskConical, also: ['/lab-submissions'] },
      ]}
    />
  );
}

/** Individual Livestock: the animals, transfers between owners, and the scan log. */
export function LivestockTabs() {
  return (
    <PageTabs
      label="Individual Livestock"
      tabs={[
        { to: '/animals', label: 'Animals', icon: Tag },
        { to: '/ownership', label: 'Transfers', icon: ArrowRightLeft },
        { to: '/scan-log', label: 'Scan Log', icon: History },
      ]}
    />
  );
}
