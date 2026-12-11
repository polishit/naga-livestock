import {
  ClipboardCheck,
  Megaphone,
  ScrollText,
  ArrowRightLeft,
  BookOpen,
  Boxes,
  BarChart3,
  CalendarDays,
  ClipboardList,
  FileText,
  FileWarning,
  FlaskConical,
  Home,
  LayoutGrid,
  Lightbulb,
  MapPinned,
  Nfc,
  Package,
  QrCode,
  ShieldCheck,
  Radar,
  ScanLine,
  SearchCheck,
  Settings,
  Stethoscope,
  Tag,
  TrendingUp,
  UserCog,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** One plain-language line shown in the phone menu and as a tooltip. */
  hint: string;
  adminOnly?: boolean;
  /** Reached from a tab on another page; kept here only for the page title and breadcrumbs. */
  hidden?: boolean;
}
export interface NavSection {
  id: string;
  label: string | null;
  /** Short name for the phone bottom bar. */
  short?: string;
  icon?: LucideIcon;
  items: NavItem[];
}

/**
 * Five tabs: the Dashboard and the four modules. Staff accounts, the audit log and settings are in
 * the account menu (top right), not a tab.
 */
export const NAV: NavSection[] = [
  {
    id: 'home',
    label: null,
    short: 'Home',
    icon: LayoutGrid,
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutGrid, hint: 'Summary of the whole city' },
      {
        to: '/todo',
        label: 'To Do',
        icon: ClipboardCheck,
        hint: 'Everything owners sent that waits for the office, in one list',
      },
    ],
  },
  {
    id: 'registry',
    label: 'Registration Management',
    short: 'Registry',
    icon: BookOpen,
    items: [
      {
        to: '/owners',
        label: 'Livestock Owners',
        icon: Users,
        hint: 'Owner masterlist, with new owner applications on top',
      },
      { to: '/farms', label: 'Farms', icon: Home, hint: 'Farms, with new farm applications on top' },
      {
        to: '/animals',
        label: 'Individual Livestock',
        icon: Tag,
        hint: 'Each tagged or chipped animal, with its ear tag and RFID chip',
      },
      {
        to: '/population',
        label: 'Herd Counts',
        icon: ClipboardList,
        hint: 'Monthly head counts, with owner updates waiting on top',
      },
      {
        to: '/ownership',
        label: 'Transfers',
        icon: ArrowRightLeft,
        hint: 'Animals sold or moved between owners',
      },
    ],
  },
  {
    id: 'services',
    label: 'Service Availment',
    short: 'Services',
    icon: Stethoscope,
    items: [
      {
        to: '/service-catalog',
        label: 'Service Catalog',
        icon: BookOpen,
        hint: 'Services owners can request, with requirements, fee and availability',
      },
      {
        to: '/scan',
        label: 'Scan Tag',
        icon: ScanLine,
        hint: 'Scan a QR tag, RFID chip or owner card',
        hidden: true,
      },
      {
        to: '/serve',
        label: 'Scan & Serve',
        icon: ScanLine,
        hint: 'Scan the animals getting a service and record it once for all',
      },
      {
        to: '/vaccination-schedule',
        label: 'Service Schedule',
        icon: CalendarDays,
        hint: 'Owner requests waiting on top, then the calendar of activities and doses due',
      },
      {
        to: '/services',
        label: 'Service Records',
        icon: ClipboardCheck,
        hint: 'Vaccinations, deworming, check-ups and farm visits done',
      },
    ],
  },
  {
    id: 'logistics',
    label: 'Logistics & Supplies',
    short: 'Supplies',
    icon: Package,
    items: [
      {
        to: '/supplies',
        label: 'Inventory',
        icon: Boxes,
        hint: 'Vaccines, dewormers, medicines and other supplies in stock',
      },
      {
        to: '/supplies/forecast',
        label: 'Supply Forecast',
        icon: TrendingUp,
        hint: 'What the next 30, 60 and 90 days will use, and what to reorder',
      },
      {
        to: '/manpower',
        label: 'Manpower',
        icon: UsersRound,
        hint: 'Field staff, the next two weeks of work and staff needed per drive',
      },
      {
        to: '/tags',
        label: 'QR Tag Stock',
        icon: QrCode,
        hint: 'Blank QR ear tags to print, and the tags already on animals',
      },
      {
        to: '/chips',
        label: 'RFID Chip Stock',
        icon: Nfc,
        hint: 'Chips in stock, on animals, to collect and returned for reuse',
      },
    ],
  },
  {
    id: 'monitoring',
    label: 'Reports, Assistance & Monitoring',
    short: 'Monitor',
    icon: Radar,
    items: [
      {
        to: '/gis-map',
        label: 'Livestock Map',
        icon: MapPinned,
        hint: 'Farms by species and the totals of each barangay',
      },
      {
        to: '/disease-monitoring',
        label: 'Disease Monitoring',
        icon: Radar,
        hint: 'Cases, monitoring zones, the farms inside them and the outbreak over time',
      },
      {
        to: '/cases',
        label: 'Disease Reports',
        icon: FileWarning,
        hint: 'Disease cases, with owner reports waiting on top',
      },
      {
        to: '/laboratory',
        label: 'Laboratory',
        icon: FlaskConical,
        hint: 'Every sample: send it to the laboratory and enter the result',
      },
      {
        to: '/missing',
        label: 'Missing & Found Livestock',
        icon: SearchCheck,
        hint: 'Animals reported missing, and found animals matched to their owners by scanning',
      },
      {
        to: '/checks',
        label: 'Livestock Checks',
        icon: ShieldCheck,
        hint: 'Animals not seen for a long time, field audits by scanning, and the scan log',
      },
      { to: '/announcements', label: 'Announcements', icon: Megaphone, hint: 'Advisories sent to owners' },
      {
        to: '/decision-support',
        label: 'Decision Support',
        icon: Lightbulb,
        hint: 'What needs a decision now: hotspots, overdue doses, supplies, staff, chipping',
      },
      {
        to: '/reports',
        label: 'Reports',
        icon: FileText,
        hint: 'Every report, including the monthly accomplishment report, to view, print or export',
      },
      { to: '/analytics', label: 'Analytics', icon: BarChart3, hint: 'Charts and trends' },
    ],
  },
  {
    // In the account menu, not a tab; kept here for page titles and breadcrumbs.
    id: 'admin',
    label: 'Administration',
    items: [
      {
        to: '/users',
        label: 'User Management',
        icon: UserCog,
        hint: 'Staff accounts and roles',
        adminOnly: true,
        hidden: true,
      },
      {
        to: '/audit-log',
        label: 'Audit Log',
        icon: ScrollText,
        hint: 'Who changed what, and when',
        adminOnly: true,
        hidden: true,
      },
      {
        to: '/settings',
        label: 'System Settings',
        icon: Settings,
        hint: 'Office details and defaults',
        hidden: true,
      },
    ],
  },
];

/** The tabs shown in the menu: sections with at least one visible page. */
export const TABS = NAV.filter((s) => s.id !== 'admin');

/** Pages without a menu item of their own, shown under the page they belong to. */
const PART_OF: Record<string, string> = { '/lab-submissions': '/laboratory' };

/** Breadcrumb info for a pathname. */
export function crumbsFor(pathname: string): { trail: { label: string; to?: string }[]; title: string } {
  if (pathname === '/') return { trail: [{ label: 'Dashboard' }], title: 'Dashboard' };
  const parts = pathname.split('/').filter(Boolean);
  // A page with its own menu item under another (e.g. /supplies/forecast) matches exactly first.
  const exact = NAV.flatMap((s) => s.items.map((i) => ({ s, i }))).find((x) => x.i.to === pathname);
  if (exact)
    return {
      trail: [{ label: 'Home', to: '/' }, ...(exact.s.label ? [{ label: exact.s.label }] : [])],
      title: exact.i.label,
    };
  const base = PART_OF[`/${parts[0]}`] ?? `/${parts[0]}`;
  for (const s of NAV) {
    const item = s.items.find((i) => i.to === base);
    if (item) {
      const trail: { label: string; to?: string }[] = [{ label: 'Home', to: '/' }];
      if (s.label) trail.push({ label: s.label });
      if (parts.length > 1) {
        trail.push({ label: item.label, to: item.to });
        return { trail, title: parts[1] === 'new' ? `New · ${item.label}` : item.label };
      }
      return { trail, title: item.label };
    }
  }
  return { trail: [{ label: 'Home', to: '/' }], title: 'Naga City Livestock Monitoring System' };
}

/** Menu items that must match exactly, because another item's page is under them. */
export const EXACT_PATHS = new Set(
  NAV.flatMap((s) => s.items.map((i) => i.to)).filter(
    (p, _i, all) => p === '/' || all.some((q) => q !== p && q.startsWith(`${p}/`)),
  ),
);

/** The module (menu section) a pathname belongs to. */
export function sectionFor(pathname: string): NavSection | undefined {
  const first = `/${pathname.split('/').filter(Boolean)[0] ?? ''}`;
  const base = PART_OF[first] ?? first;
  return NAV.find((s) => s.items.some((i) => i.to === base));
}
