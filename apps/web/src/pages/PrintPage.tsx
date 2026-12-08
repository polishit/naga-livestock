import { ArrowLeft, Printer } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from '@/lib/hooks';
import { ErrorBox } from '@/components/page';
import { Button } from '@/components/ui';
import { QrImage } from '@/components/Qr';

interface Label {
  kind: 'tag' | 'animal' | 'owner' | 'supply';
  code: string;
  title: string;
  lines: string[];
}

/**
 * Printable QR labels: a sheet of blank ear tags, tags for animals (or every animal on a farm), or an
 * owner's QR card. Opens in its own tab; the browser's Print saves it as PDF too.
 */
export function PrintPage() {
  const [params] = useSearchParams();
  const q = new URLSearchParams();
  for (const k of ['tagIds', 'batch', 'animalIds', 'farmId', 'ownerId', 'supplyIds']) {
    const v = params.get(k);
    if (v) q.set(k, v);
  }
  const { data, isLoading, error } = useApi<Label[]>(`/api/tags/labels?${q.toString()}`);
  const card = data?.length === 1 && data[0].kind === 'owner';
  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 print:hidden">
        <div>
          <p className="text-[16px] font-semibold">Print QR {card ? 'Card' : 'Labels'}</p>
          <p className="text-[13px] text-slate-500">
            {isLoading ? 'Loading…' : `${data?.length ?? 0} label${data?.length === 1 ? '' : 's'}`} · Use
            waterproof sticker paper or laminate the tags. Choose “Save as PDF” to keep a copy.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.close()}>
            <ArrowLeft /> Close
          </Button>
          <Button onClick={() => window.print()} disabled={!data?.length}>
            <Printer /> Print
          </Button>
        </div>
      </div>
      {error ? (
        <div className="p-4">
          <ErrorBox error={error} />
        </div>
      ) : data && !data.length ? (
        <p className="p-6 text-center text-slate-600">Nothing to print.</p>
      ) : (
        <div
          className={
            card
              ? 'flex justify-center p-6'
              : 'mx-auto grid max-w-[210mm] grid-cols-2 gap-[4mm] bg-white p-[8mm] sm:grid-cols-3 print:max-w-none print:grid-cols-3 print:p-0'
          }
        >
          {data?.map((l) =>
            card ? (
              <div
                key={l.code}
                className="flex w-[86mm] items-center gap-3 rounded-lg border-2 border-emerald-700 bg-white p-3"
                style={{ breakInside: 'avoid' }}
              >
                <QrImage code={l.code} size={110} />
                <div className="min-w-0 text-left">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                    Naga City Veterinary Office
                  </p>
                  <p className="text-[10px] text-slate-500">Livestock Owner Card</p>
                  <p className="mt-1 text-[15px] font-bold leading-tight text-slate-900">{l.title}</p>
                  {l.lines.map((x) => (
                    <p key={x} className="text-[11px] leading-snug text-slate-700">
                      {x}
                    </p>
                  ))}
                </div>
              </div>
            ) : (
              <div
                key={`${l.kind}-${l.code}`}
                className="flex flex-col items-center rounded-md border border-dashed border-slate-400 p-[3mm] text-center"
                style={{ breakInside: 'avoid' }}
              >
                <QrImage code={l.code} size={118} />
                <p className="mt-1 font-mono text-[13px] font-bold text-slate-900">
                  {l.kind === 'animal' || l.kind === 'supply' ? l.code : l.title}
                </p>
                {(l.kind === 'supply' || (l.kind === 'animal' && l.code !== l.title)) && (
                  <p className="text-[10.5px] font-semibold text-slate-700">{l.title}</p>
                )}
                {l.lines.map((x) => (
                  <p key={x} className="max-w-full truncate text-[10px] leading-snug text-slate-600">
                    {x}
                  </p>
                ))}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
