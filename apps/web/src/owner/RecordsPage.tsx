import { ArrowLeft, Printer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtDate, fmtDateTime } from '@livestock/shared';
import { useApi } from '@/lib/hooks';
import { ErrorBox, Loading } from '@/components/page';
import { Button } from '@/components/ui';

interface Records {
  printedAt: string;
  owner: { code: string; fullName: string; barangay: string; contact: string | null; registeredAt: string };
  farms: { code: string; name: string; barangay: string; livestock: { species: string; count: number }[] }[];
  animals: {
    code: string;
    earTag: string | null;
    chip: string | null;
    species: string;
    sex: string;
    breed: string | null;
    status: string;
    farmName: string;
  }[];
  services: {
    code: string;
    date: string;
    type: string;
    product: string | null;
    species: string;
    count: number;
    animal: string | null;
    farmName: string;
    nextDate: string | null;
    by: string | null;
  }[];
}

/**
 * My Records (owner app): the owner's farms, tagged animals and the services of the last three
 * years, as recorded by the City Veterinary Office. Print it or save it as a PDF.
 */
export function RecordsPage() {
  const { data, isLoading, error } = useApi<Records>('/api/my/records');
  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 print:hidden">
        <Link to="/app/more" className="inline-flex items-center gap-1 text-[15px] text-slate-700">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <Button onClick={() => window.print()} disabled={!data}>
          <Printer /> Print or Save as PDF
        </Button>
      </div>
      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <div className="p-4">
          <ErrorBox error={error} />
        </div>
      ) : (
        <div className="mx-auto max-w-[210mm] space-y-5 bg-white p-6 text-[13px] text-slate-900 print:p-0">
          <header className="border-b-2 border-emerald-800 pb-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              City Veterinary Office · Naga City
            </p>
            <h1 className="text-[20px] font-bold">Livestock Owner Record</h1>
            <p>
              <b>{data.owner.fullName}</b> · Owner No. {data.owner.code} · {data.owner.barangay}, Naga City
              {data.owner.contact ? ` · ${data.owner.contact}` : ''}
            </p>
            <p className="text-[11.5px] text-slate-500">
              Registered {fmtDate(data.owner.registeredAt)} · Printed {fmtDateTime(data.printedAt)}
            </p>
          </header>

          <section>
            <h2 className="mb-1 text-[14px] font-bold">Farms</h2>
            {!data.farms.length ? (
              <p>None registered.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-left">
                    <th className="py-1 pr-2">Farm</th>
                    <th className="py-1 pr-2">Barangay</th>
                    <th className="py-1">Livestock</th>
                  </tr>
                </thead>
                <tbody>
                  {data.farms.map((f) => (
                    <tr key={f.code} className="border-b border-slate-100">
                      <td className="py-1 pr-2">
                        {f.name} <span className="text-slate-500">({f.code})</span>
                      </td>
                      <td className="py-1 pr-2">{f.barangay}</td>
                      <td className="py-1">
                        {f.livestock.map((l) => `${l.count} ${l.species}`).join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h2 className="mb-1 text-[14px] font-bold">Tagged Animals ({data.animals.length})</h2>
            {!data.animals.length ? (
              <p>No tagged animals.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-left">
                    <th className="py-1 pr-2">Animal ID</th>
                    <th className="py-1 pr-2">Kind</th>
                    <th className="py-1 pr-2">Ear Tag / Chip</th>
                    <th className="py-1">Farm</th>
                  </tr>
                </thead>
                <tbody>
                  {data.animals.map((a) => (
                    <tr key={a.code} className="border-b border-slate-100">
                      <td className="py-1 pr-2">
                        {a.code}
                        {a.status === 'MISSING' ? ' (missing)' : ''}
                      </td>
                      <td className="py-1 pr-2">
                        {a.species} ({a.sex}){a.breed ? `, ${a.breed}` : ''}
                      </td>
                      <td className="py-1 pr-2">{[a.earTag, a.chip].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="py-1">{a.farmName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h2 className="mb-1 text-[14px] font-bold">Services Received (last 3 years)</h2>
            {!data.services.length ? (
              <p>No services recorded.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-left">
                    <th className="py-1 pr-2">Date</th>
                    <th className="py-1 pr-2">Service</th>
                    <th className="py-1 pr-2">Animals</th>
                    <th className="py-1 pr-2">Farm</th>
                    <th className="py-1">Next</th>
                  </tr>
                </thead>
                <tbody>
                  {data.services.map((v) => (
                    <tr key={v.code} className="border-b border-slate-100" style={{ breakInside: 'avoid' }}>
                      <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(v.date)}</td>
                      <td className="py-1 pr-2">
                        {v.type}
                        {v.product ? `: ${v.product}` : ''}
                        <span className="block text-[11px] text-slate-500">
                          {v.code}
                          {v.by ? ` · ${v.by}` : ''}
                        </span>
                      </td>
                      <td className="py-1 pr-2">{v.animal ?? `${v.count} ${v.species}`}</td>
                      <td className="py-1 pr-2">{v.farmName}</td>
                      <td className="py-1 whitespace-nowrap">{v.nextDate ? fmtDate(v.nextDate) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="border-t border-slate-200 pt-2 text-[11px] text-slate-500">
            This is a copy of the records of the City Veterinary Office of Naga City. For a certified copy,
            visit the office.
          </p>
        </div>
      )}
    </div>
  );
}
