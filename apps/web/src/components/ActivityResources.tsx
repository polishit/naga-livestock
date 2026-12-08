import { Boxes, Pencil, Plus, Trash2, Users, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useStaffNames } from './ChoiceInput';
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from './ui';

interface Resources {
  activityId: number;
  status: string;
  expectedHeads: number;
  servedHeads: number;
  staffNeeded: number;
  staff: string[];
  equipment: string | null;
  supplies: {
    itemId: number;
    name: string;
    unit: string;
    onHand: number;
    planned: number;
    issued: number;
    returned: number;
    used: number;
    withTeam: number;
  }[];
}

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/\.?0+$/, ''));

/**
 * Resources of an activity (Logistics): staff, supplies and equipment planned, then the supplies
 * issued to the team, used on the animals served, and returned.
 */
export function ActivityResources({ activityId, canEdit }: { activityId: number; canEdit: boolean }) {
  const { data } = useApi<Resources>(`/api/supplies/activity/${activityId}/resources`);
  const [editing, setEditing] = useState(false);
  if (!data) return null;
  const closed = data.status === 'CANCELLED';
  return (
    <div className="border-b border-slate-100 p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-semibold">Resources</p>
        {canEdit && !closed && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> Plan Resources
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 text-[14px] sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 font-medium text-slate-700">
            <Users className="h-4 w-4" /> Staff
          </p>
          <p className="mt-1">
            <b>{data.staff.length}</b> assigned
            {data.staffNeeded > 0 && (
              <span className={data.staff.length < data.staffNeeded ? ' text-amber-700' : ' text-slate-500'}>
                {' '}
                · {data.staffNeeded} needed for {data.expectedHeads} head
              </span>
            )}
          </p>
          {data.staff.length > 0 && <p className="text-[13px] text-slate-600">{data.staff.join(', ')}</p>}
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 font-medium text-slate-700">
            <Boxes className="h-4 w-4" /> Animals
          </p>
          <p className="mt-1">
            <b>{data.servedHeads}</b> served of {data.expectedHeads} signed up
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 font-medium text-slate-700">
            <Wrench className="h-4 w-4" /> Equipment
          </p>
          <p className="mt-1 whitespace-pre-line text-[13.5px]">{data.equipment ?? '—'}</p>
        </div>
      </div>
      {data.supplies.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13.5px]">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[12px] uppercase tracking-wide text-slate-500">
                <th className="py-1.5 pr-2">Supply</th>
                <th className="px-2 text-right">Planned</th>
                <th className="px-2 text-right">Issued</th>
                <th className="px-2 text-right">Used</th>
                <th className="px-2 text-right">Returned</th>
                <th className="pl-2 text-right">Still with Team</th>
              </tr>
            </thead>
            <tbody>
              {data.supplies.map((s) => (
                <tr key={s.itemId} className="border-b border-slate-100 last:border-0">
                  <td className="py-1.5 pr-2">
                    <Link className="underline" to={`/supplies?item=${s.itemId}`}>
                      {s.name}
                    </Link>
                  </td>
                  <td className="px-2 text-right">{n(s.planned)}</td>
                  <td className={s.issued < s.planned ? 'px-2 text-right text-amber-700' : 'px-2 text-right'}>
                    {n(s.issued)}
                  </td>
                  <td className="px-2 text-right">{n(s.used)}</td>
                  <td className="px-2 text-right">{n(s.returned)}</td>
                  <td
                    className={
                      s.withTeam > 0 ? 'pl-2 text-right font-semibold text-amber-800' : 'pl-2 text-right'
                    }
                  >
                    {n(s.withTeam)} {s.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[12.5px] text-slate-500">
            Issue supplies to this activity from the Inventory (Issue → an activity). After the activity,
            return what was not used.
          </p>
        </div>
      ) : (
        <p className="mt-2 text-[13.5px] text-slate-500">No supplies planned or issued yet.</p>
      )}
      <PlanDialog open={editing} onClose={() => setEditing(false)} data={data} />
    </div>
  );
}

function PlanDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: Resources }) {
  const qc = useQueryClient();
  const staffNames = useStaffNames();
  const items = useApi<{ id: number; name: string; unit: string; archived: boolean }[]>(
    open ? '/api/supplies' : null,
  );
  const [staff, setStaff] = useState<string[]>([]);
  const [rows, setRows] = useState<{ itemId: string; quantity: string }[]>([]);
  const [equipment, setEquipment] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setStaff(data.staff);
    setRows(
      data.supplies
        .filter((s) => s.planned > 0)
        .map((s) => ({ itemId: String(s.itemId), quantity: String(s.planned) })),
    );
    setEquipment(data.equipment ?? '');
    setProblem(null);
  }, [open, data]);
  const save = async () => {
    const supplies = rows.filter((r) => r.itemId);
    if (supplies.some((r) => !(Number(r.quantity) > 0)))
      return setProblem('Enter a quantity for each supply');
    if (new Set(supplies.map((r) => r.itemId)).size !== supplies.length)
      return setProblem('Each supply only once');
    setBusy(true);
    setProblem(null);
    try {
      await api.put(`/api/supplies/activity/${data.activityId}/plan`, {
        staff,
        supplies: supplies.map((r) => ({ itemId: Number(r.itemId), quantity: Number(r.quantity) })),
        equipment,
      });
      toast.success('Resources saved.');
      void qc.invalidateQueries();
      onClose();
    } catch (e) {
      setProblem(
        e instanceof ApiError ? (Object.values(e.fieldErrors ?? {})[0]?.[0] ?? e.message) : 'Could not save.',
      );
    } finally {
      setBusy(false);
    }
  };
  const allStaff = [...new Set([...staffNames, ...staff])];
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Plan Resources"
      size="md"
      guardChanges={false}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label="Staff"
          hint={
            data.staffNeeded
              ? `${data.staffNeeded} needed for ${data.expectedHeads} head signed up`
              : undefined
          }
        >
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {allStaff.map((s) => (
              <Checkbox
                key={s}
                label={s}
                checked={staff.includes(s)}
                onChange={(v) => setStaff((l) => (v ? [...l, s] : l.filter((x) => x !== s)))}
              />
            ))}
          </div>
        </Field>
        <div>
          <p className="mb-1.5 text-[14px] font-medium text-slate-800">Supplies Needed</p>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="flex gap-2">
                <Select
                  aria-label="Supply"
                  className="flex-1"
                  value={r.itemId}
                  onChange={(e) =>
                    setRows((l) => l.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)))
                  }
                >
                  <option value="">Select…</option>
                  {items.data
                    ?.filter((x) => !x.archived)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} ({x.unit})
                      </option>
                    ))}
                </Select>
                <Input
                  aria-label="Quantity"
                  className="w-28"
                  type="number"
                  min={0}
                  step="any"
                  value={r.quantity}
                  onChange={(e) =>
                    setRows((l) => l.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))
                  }
                />
                <Button
                  variant="ghost"
                  aria-label="Remove"
                  onClick={() => setRows((l) => l.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRows((l) => [...l, { itemId: '', quantity: '' }])}
            >
              <Plus /> Add Supply
            </Button>
          </div>
        </div>
        <Field label="Equipment">
          <Textarea
            rows={2}
            value={equipment}
            maxLength={500}
            onChange={(e) => setEquipment(e.target.value)}
            placeholder="e.g. 2 cooler boxes, 1 vaccination gun, ropes, tent"
          />
        </Field>
        {problem && <p className="text-[14px] text-red-600">{problem}</p>}
      </div>
    </Dialog>
  );
}
