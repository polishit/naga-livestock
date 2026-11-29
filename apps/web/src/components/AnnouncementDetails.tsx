import { CalendarDays, ClipboardList, MapPin, Phone } from 'lucide-react';
import { ANNOUNCEMENT_CATEGORY_LABELS, fmtDate, type AnnouncementCategory } from '@livestock/shared';
import { Badge } from '@/components/ui';

export interface AnnouncementInfo {
  category?: string | null;
  eventDate?: string | null;
  eventTime?: string | null;
  venue?: string | null;
  species?: string[] | null;
  requirements?: string | null;
  contactPerson?: string | null;
  contactNumber?: string | null;
  validUntil?: string | null;
}

export function categoryLabel(c?: string | null) {
  return ANNOUNCEMENT_CATEGORY_LABELS[(c ?? 'GENERAL') as AnnouncementCategory] ?? 'General notice';
}

/** The extra details of an announcement: when, where, for which animals, what to bring, who to call. */
export function AnnouncementDetails({ a }: { a: AnnouncementInfo }) {
  const when = [a.eventDate && fmtDate(a.eventDate), a.eventTime].filter(Boolean).join(', ');
  const contact = [a.contactPerson, a.contactNumber].filter(Boolean).join(' · ');
  const rows = [
    when && { icon: CalendarDays, label: 'When', text: when },
    a.venue && { icon: MapPin, label: 'Where', text: a.venue },
    a.requirements && { icon: ClipboardList, label: 'Bring / requirements', text: a.requirements },
    contact && { icon: Phone, label: 'Contact', text: contact },
  ].filter(Boolean) as { icon: typeof MapPin; label: string; text: string }[];
  if (!rows.length && !a.species?.length && !a.validUntil) return null;
  return (
    <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[14px]">
      {rows.map((r) => (
        <p key={r.label} className="flex items-start gap-2">
          <r.icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden />
          <span>
            <span className="font-medium text-slate-700">{r.label}: </span>
            {r.text}
          </span>
        </p>
      ))}
      {!!a.species?.length && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-slate-700">For:</span>
          {a.species.map((s) => (
            <Badge key={s} tone="slate">
              {s}
            </Badge>
          ))}
        </div>
      )}
      {a.validUntil && <p className="text-[12px] text-slate-500">Shown until {fmtDate(a.validUntil)}</p>}
    </div>
  );
}
