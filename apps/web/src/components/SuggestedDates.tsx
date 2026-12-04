import { CalendarCheck, Sparkles } from 'lucide-react';
import type { DateSuggestion } from '@livestock/shared';
import { fmtDate } from '@livestock/shared';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';

const weekday = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

/**
 * Suggested dates for a service: working days with room for the field team, preferring days the team
 * is already in the barangay and the day the next dose is due. Tapping one fills in the date.
 */
export function SuggestedDates({
  url,
  value,
  onPick,
  note = 'Tap a date to use it.',
}: {
  /** /api/serve/suggest?… (staff) or /api/my/suggest-dates?… (owner app); null hides it */
  url: string | null;
  value?: string;
  onPick: (date: string) => void;
  note?: string;
}) {
  const { data, isLoading } = useApi<{ suggestions: DateSuggestion[]; dueDate: string | null }>(url);
  if (!url) return null;
  return (
    <div className="rounded-lg border border-brand/25 bg-brand-light/50 p-3">
      <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-brand-dark">
        <Sparkles className="h-4 w-4" /> Suggested Dates
      </p>
      {isLoading ? (
        <p className="mt-1 text-[13px] text-slate-500">Finding good days…</p>
      ) : !data?.suggestions.length ? (
        <p className="mt-1 text-[13px] text-slate-600">
          No open day in the next three weeks. Choose a date below.
        </p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {data.suggestions.map((s) => (
              <button
                key={s.date}
                type="button"
                onClick={() => onPick(s.date)}
                aria-pressed={value === s.date}
                aria-label={`Use ${fmtDate(s.date)}`}
                className={cn(
                  'rounded-lg border bg-white px-3 py-2 text-left transition-colors hover:border-brand',
                  value === s.date ? 'border-brand ring-2 ring-brand/30' : 'border-slate-200',
                )}
              >
                <span className="flex items-center gap-1.5 text-[14.5px] font-semibold text-slate-900">
                  <CalendarCheck className="h-4 w-4 text-brand-strong" />
                  {weekday(s.date)}, {fmtDate(s.date)}
                </span>
                <span className="mt-0.5 block text-[12.5px] leading-snug text-slate-600">{s.reasons[0]}</span>
                {s.reasons[1] && (
                  <span className="block text-[12px] text-slate-500">{s.reasons[s.reasons.length - 1]}</span>
                )}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[12.5px] text-slate-500">
            {data.dueDate ? `The next dose is due ${fmtDate(data.dueDate)}. ` : ''}
            {note}
          </p>
        </>
      )}
    </div>
  );
}
