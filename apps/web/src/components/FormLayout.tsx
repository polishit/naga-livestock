import { ChevronDown, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * One group of a form ("Farm and animals", "Service details", "Photos"): a short heading, an
 * optional line explaining it, and its fields in a tidy grid. Forms built from these read top to
 * bottom in the order the work is done.
 */
export function FormSection({
  title,
  description,
  icon: Icon,
  children,
  cols = 2,
  className,
  aside,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  children: ReactNode;
  /** Columns on wider screens (phones always use one) */
  cols?: 1 | 2 | 3 | 4;
  className?: string;
  /** Something small at the right of the heading (a button, a count) */
  aside?: ReactNode;
}) {
  return (
    <section
      className={cn(
        'form-section rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]',
        className,
      )}
    >
      <header className="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
        {Icon && (
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-light text-brand-dark">
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-6 text-slate-900">{title}</h3>
          {description && <p className="text-[13px] leading-snug text-slate-500">{description}</p>}
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </header>
      <div
        className={cn(
          'grid grid-cols-1 gap-x-4 gap-y-4 p-4',
          cols === 2 && 'sm:grid-cols-2',
          cols === 3 && 'sm:grid-cols-3',
          cols === 4 && 'sm:grid-cols-2 lg:grid-cols-4',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** Sections of a form, evenly spaced. */
export function FormStack({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('space-y-4', className)}>{children}</div>;
}

/**
 * A drop-down that allows several choices (clinical signs, kinds of livestock…). The choices are
 * shown as chips on the closed drop-down; open it to tick or untick.
 */
export function MultiSelect({
  value,
  onChange,
  options,
  labels,
  placeholder = 'Select…',
  label,
  invalid,
  columns = 2,
  id,
  size = 'md',
}: {
  value: string[];
  onChange: (v: string[]) => void;
  options: readonly string[];
  labels?: Record<string, string>;
  placeholder?: string;
  /** Accessible name of the drop-down */
  label: string;
  invalid?: boolean;
  columns?: 1 | 2;
  id?: string;
  /** lg: bigger, for the owner app */
  size?: 'md' | 'lg';
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const name = (o: string) => labels?.[o] ?? o;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        id={id}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-invalid={invalid || undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg border bg-white px-3 py-1.5 text-left shadow-sm transition-colors',
          size === 'lg' ? 'min-h-12 text-[16px]' : 'min-h-10 text-[15px]',
          'focus:outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25',
          invalid ? 'border-red-400' : 'border-slate-300 hover:border-slate-400',
        )}
      >
        <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {value.length === 0 ? (
            <span className="py-0.5 text-slate-400">{placeholder}</span>
          ) : (
            value.map((v) => (
              <span
                key={v}
                className="inline-flex items-center gap-1 rounded-md bg-brand-light px-2 py-0.5 text-[13px] font-medium text-brand-dark"
              >
                {name(v)}
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={`Remove ${name(v)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(v);
                  }}
                  className="rounded hover:bg-brand/15"
                >
                  <X className="h-3 w-3" />
                </span>
              </span>
            ))
          )}
        </span>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div
          id={listId}
          role="group"
          aria-label={label}
          className="absolute inset-x-0 z-[60] mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          <div className={cn('grid gap-0.5', columns === 2 && 'sm:grid-cols-2')}>
            {options.map((o) => {
              const on = value.includes(o);
              return (
                <label
                  key={o}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5',
                    size === 'lg' ? 'min-h-11 py-2.5 text-[16px]' : 'py-2 text-[14.5px]',
                    on ? 'bg-brand-light/70 text-brand-dark' : 'text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(o)}
                    className={cn(
                      'shrink-0 rounded border-slate-300 accent-brand-strong',
                      size === 'lg' ? 'h-5 w-5' : 'h-4 w-4',
                    )}
                  />
                  {name(o)}
                </label>
              );
            })}
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-slate-100 px-1.5 pt-1.5">
            <span className="text-[12.5px] text-slate-500">{value.length} selected</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md px-2.5 py-1 text-[13px] font-semibold text-brand-dark hover:bg-brand-light"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
