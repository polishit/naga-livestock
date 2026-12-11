import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { PageHeader } from '@/components/page';
import { Card } from '@/components/ui';
import { ScanModeCard } from './ChecksPage';
import { ScanAnswer, ScanBox, scanLookup, type ScanResult } from '@/components/ScanTag';

/** Scan page: opened by a QR link (/s/…) or the Scan Tag button, with what was found. */
export function ScanPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [result, setResult] = useState<ScanResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!q) return;
    setProblem(null);
    scanLookup(q)
      .then(setResult)
      .catch((e) => setProblem(e instanceof ApiError ? e.message : 'Could not look it up. Try again.'));
  }, [q]);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title="Scan Tag"
        subtitle="Scan an RFID chip, the QR on an animal's record or an owner card, or type the number."
      />
      <div className="mb-4">
        <ScanModeCard />
      </div>
      <Card className="space-y-4 p-4">
        <ScanBox onResult={(r) => setResult(r)} autoFocus={!q} />
        {problem && <p className="text-[14px] text-red-600">{problem}</p>}
        {result && <ScanAnswer r={result} />}
      </Card>
    </div>
  );
}
