import { ChevronLeft, ChevronRight, ChevronsUpDown, ChevronDown, ChevronUp, Search } from 'lucide-react';
import { isValidElement, useMemo, useState, type ReactNode } from 'react';
import { cn, toTitle } from '@/lib/utils';
import { EmptyState, Input, Spinner } from './ui';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell?: (row: T) => ReactNode;
  /** Value used for sorting; defaults to row[key]. Set to false to disable sorting. */
  sort?: ((row: T) => string | number | null | undefined) | false;
  className?: string;
  headerClassName?: string;
  /**
   * Where the column goes on a phone card (chosen from the column key when not set):
   * title, meta (top right), sub (line under the title), badge (chip row), field (label + value grid),
   * wide (full-width note), actions (card footer) or hide.
   */
  mobile?: MobileSlot;
}

type MobileSlot = 'title' | 'meta' | 'sub' | 'badge' | 'field' | 'wide' | 'actions' | 'hide';

const SUB_KEYS = ['ownerName', 'owner', 'barangay', 'farmName', 'farm', 'contact'];
const BADGE_KEYS = [
  'status',
  'recordStatus',
  'mapped',
  'label',
  'livestockRaised',
  'stage',
  'result',
  'photos',
  'role',
];
const WIDE_KEYS = ['remarks', 'notes', 'reason', 'symptoms'];

/** Which part of a phone card a column fills. */
function slotOf<T>(c: Column<T>, i: number, titleKey: string): MobileSlot {
  if (c.mobile) return c.mobile;
  if (c.key === titleKey) return 'title';
  if (c.key === 'actions' || (c.header === '' && c.sort === false)) return 'actions';
  // The top-right corner holds a short code or date only; anything longer goes under the title.
  if (i === 0)
    return /code|date|at$|month|^no$|^id$/i.test(c.key) || /code|date|no\./i.test(String(c.header))
      ? 'meta'
      : 'sub';
  if (SUB_KEYS.includes(c.key)) return 'sub';
  if (BADGE_KEYS.includes(c.key)) return 'badge';
  if (WIDE_KEYS.includes(c.key)) return 'wide';
  return 'field';
}

const blank = (v: unknown): boolean =>
  v == null ||
  v === false ||
  v === '' ||
  v === '—' ||
  // A muted dash such as <span className="text-slate-400">—</span>
  (isValidElement(v) &&
    typeof v.type === 'string' &&
    (v.props as { children?: unknown }).children !== undefined &&
    blank((v.props as { children?: unknown }).children));

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  rowKey: (row: T) => string | number;
  onRowClick?: (row: T) => void;
  /** Text used by the built-in search box; omit to hide it. */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  /** Extra filter controls rendered next to search. */
  toolbar?: ReactNode;
  /** Rows per page; 0 disables pagination and shows "N records". */
  pageSize?: number;
  empty?: ReactNode;
  defaultSort?: { key: string; dir: 'asc' | 'desc' };
  footerNote?: ReactNode;
  hideFooter?: boolean;
  minWidth?: number;
  dense?: boolean;
  /** Separate the toolbar from the header with a heavier line (matches some screens). */
  toolbarDivider?: boolean;
  /** Column key used as the card title on phones (defaults to the second column). */
  mobileTitle?: string;
  /** false: headers are plain text (no click-to-sort); rows keep the defaultSort order. */
  sortable?: boolean;
  /** Text already in the search box when the list opens (e.g. a scanned chip number). */
  initialSearch?: string;
}

/** Table headers are always shown in Title Case so every table looks the same. */
const head = (h: ReactNode) => (typeof h === 'string' ? toTitle(h) : h);

export function DataTable<T>({
  columns,
  rows,
  loading,
  rowKey,
  onRowClick,
  searchText,
  searchPlaceholder = 'Search...',
  toolbar,
  pageSize = 15,
  empty = 'No records found.',
  defaultSort,
  footerNote,
  hideFooter,
  minWidth = 760,
  dense,
  toolbarDivider,
  mobileTitle,
  sortable = true,
  initialSearch = '',
}: Props<T>) {
  const [q, setQ] = useState(initialSearch);
  const [sort, setSort] = useState(defaultSort ?? null);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    let r = rows ?? [];
    if (searchText && q.trim()) {
      const needle = q.trim().toLowerCase();
      r = r.filter((x) => searchText(x).toLowerCase().includes(needle));
    }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      const get = c && typeof c.sort === 'function' ? c.sort : (x: T) => (x as any)[sort.key];
      r = [...r].sort((a, b) => {
        const va = get(a);
        const vb = get(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const cmp =
          typeof va === 'number' && typeof vb === 'number'
            ? va - vb
            : String(va).localeCompare(String(vb), undefined, { numeric: true });
        return sort.dir === 'asc' ? cmp : -cmp;
      });
    }
    return r;
  }, [rows, q, sort, columns, searchText]);

  const pages = pageSize ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1;
  const current = Math.min(page, pages - 1);
  const visible = pageSize ? filtered.slice(current * pageSize, current * pageSize + pageSize) : filtered;

  const toggleSort = (key: string) => {
    setPage(0);
    setSort((s) =>
      !s || s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null,
    );
  };

  const showToolbar = !!searchText || !!toolbar;

  return (
    <div>
      {showToolbar && (
        <div
          role="search"
          aria-label="Filters"
          className={cn(
            'flex flex-wrap items-center gap-2 bg-white px-4 py-3',
            toolbarDivider ? 'border-b-2 border-slate-700/80' : 'border-b border-slate-100',
          )}
        >
          {searchText && (
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(0);
                }}
                placeholder={searchPlaceholder}
                className="pl-9"
                aria-label="Search table"
              />
            </div>
          )}
          {toolbar}
        </div>
      )}
      {/* Phones: each row becomes a compact card */}
      <div className="sm:hidden" data-record-cards>
        {loading ? (
          <div className="py-10 text-center">
            <Spinner className="mx-auto" />
          </div>
        ) : visible.length === 0 ? (
          <EmptyState>{empty}</EmptyState>
        ) : (
          <ul className="space-y-3 py-3">
            {visible.map((row) => {
              const titleKey = mobileTitle ?? columns[1]?.key ?? columns[0]?.key;
              const slots = columns.map((c, i) => ({ c, slot: slotOf(c, i, titleKey) }));
              const pick = (slot: MobileSlot) => slots.filter((x) => x.slot === slot).map((x) => x.c);
              const raw = (c: Column<T>) => (row as any)[c.key];
              const render = (c: Column<T>) => (c.cell ? c.cell(row) : (raw(c) ?? '—'));
              // Empty values ("—") are left off the card so it shows only what is known.
              const has = (c: Column<T>) => !blank(c.cell ? c.cell(row) : raw(c));
              const title = pick('title')[0];
              const meta = pick('meta').filter(has);
              const sub = pick('sub').filter((c) => (c.key in (row as object) ? !blank(raw(c)) : true));
              const badges = pick('badge');
              const fields = pick('field').filter(has);
              const wide = pick('wide').filter((c) => (c.key in (row as object) ? !blank(raw(c)) : true));
              const actions = pick('actions');
              return (
                <li
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    'rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]',
                    onRowClick && 'cursor-pointer active:bg-slate-50',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[16px] font-semibold leading-snug text-slate-900">
                        {title ? render(title) : null}
                      </div>
                      {sub.length > 0 && (
                        <p className="mt-0.5 text-[13.5px] leading-snug text-slate-500">
                          {sub.map((c, i) => (
                            <span key={c.key}>
                              {i > 0 && <span aria-hidden> · </span>}
                              {render(c)}
                            </span>
                          ))}
                        </p>
                      )}
                    </div>
                    {meta.length > 0 && (
                      <div className="flex shrink-0 items-center gap-1 pt-0.5 text-[12.5px] font-medium tabular-nums text-slate-500">
                        {meta.map((c) => (
                          <span key={c.key}>{render(c)}</span>
                        ))}
                        {onRowClick && <ChevronRight className="-mr-1 h-4 w-4 text-slate-300" aria-hidden />}
                      </div>
                    )}
                  </div>
                  {badges.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {badges.map((c) => (
                        <span
                          key={c.key}
                          className="inline-flex"
                          title={typeof c.header === 'string' ? toTitle(c.header) : undefined}
                        >
                          {render(c)}
                        </span>
                      ))}
                    </div>
                  )}
                  {fields.length > 0 && (
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-3">
                      {fields.map((c) => (
                        <div key={c.key} className="min-w-0">
                          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            {head(c.header)}
                          </dt>
                          <dd className="mt-0.5 min-w-0 break-words text-[14.5px] text-slate-800">
                            {render(c)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {wide.map((c) => (
                    <div
                      key={c.key}
                      className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[14px] text-slate-600"
                    >
                      <span className="sr-only">{head(c.header)}: </span>
                      {render(c)}
                    </div>
                  ))}
                  {actions.length > 0 && (
                    <div
                      className="mt-3 flex justify-end gap-1 border-t border-slate-100 pt-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {actions.map((c) => (
                        <span key={c.key}>{render(c)}</span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-left" style={{ minWidth }}>
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={cn(
                    'whitespace-nowrap px-3 py-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 first:pl-4 last:pr-4',
                    c.headerClassName,
                  )}
                >
                  {c.sort === false || !sortable ? (
                    head(c.header)
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800"
                    >
                      {head(c.header)}
                      {sort?.key === c.key ? (
                        sort.dir === 'asc' ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )
                      ) : (
                        <ChevronsUpDown className="h-3 w-3 opacity-60" />
                      )}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns.length} className="py-10 text-center">
                  <Spinner className="mx-auto" />
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={columns.length}>
                  <EmptyState>{empty}</EmptyState>
                </td>
              </tr>
            ) : (
              visible.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    'border-b border-slate-100 last:border-0',
                    onRowClick && 'cursor-pointer hover:bg-slate-50',
                  )}
                >
                  {columns.map((c, ci) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-3 text-[15px] text-slate-800 first:pl-4 last:pr-4',
                        dense ? 'py-2' : 'py-3',
                        ci === 0 && 'whitespace-nowrap',
                        c.className,
                      )}
                    >
                      {c.cell ? c.cell(row) : ((row as any)[c.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {!hideFooter && !loading && (
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2.5 text-[13px] text-slate-500">
          <span>
            {pageSize && filtered.length > pageSize
              ? `${current * pageSize + 1}–${Math.min(filtered.length, (current + 1) * pageSize)} of ${filtered.length}`
              : `${filtered.length} record${filtered.length === 1 ? '' : 's'}`}
            {footerNote && <span className="ml-2">{footerNote}</span>}
          </span>
          {pageSize > 0 && filtered.length > pageSize && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous page"
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
                className="rounded p-1 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Next page"
                disabled={current >= pages - 1}
                onClick={() => setPage(current + 1)}
                className="rounded p-1 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
