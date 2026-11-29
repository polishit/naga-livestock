import { ExternalLink, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { fmtDate } from '@livestock/shared';
import { api, uploadFile } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { BackButton } from '@/components/BackButton';
import { Avatar, ChatHeader, MessageThread, type ThreadItem } from '@/components/MessageThread';
import { closeMessages, openMessages } from '@/components/MessagesFab';
import { ErrorBox, Loading } from '@/components/page';
import { EmptyState, Input } from '@/components/ui';

/**
 * Messages with livestock owners (floating window, opened from the button at the bottom-right). Each owner has one conversation that also shows their
 * transactions with the office (what they sent and what was decided). Every staff member can
 * reply; the owner sees the reply as coming from the City Veterinary Office.
 */

interface Conversation {
  ownerId: number;
  code: string;
  fullName: string;
  barangay: string;
  status: string;
  lastAt: string | null;
  last: { fromOwner: boolean; text: string; at: string } | null;
  unread: number;
}
interface Thread {
  owner: {
    id: number;
    code: string;
    fullName: string;
    barangay: string;
    contact: string | null;
    status: string;
    account: { id: number; lastLoginAt: string | null } | null;
  };
  items: ThreadItem[];
}

/**
 * The conversations with owners, shown in the floating Messages window (bottom-right of every
 * page). The list and the open conversation take the whole window, one at a time.
 */
export function MessagesPanel({
  ownerId,
  onSelect,
}: {
  ownerId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const [q, setQ] = useState('');
  const { data, isLoading, error } = useApi<Conversation[]>('/api/messages', { refetchInterval: 30_000 });
  if (ownerId) return <ThreadPanel ownerId={ownerId} onBack={() => onSelect(null)} />;
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const term = q.trim().toLowerCase();
  const rows = term
    ? data.filter((c) => `${c.fullName} ${c.code} ${c.barangay}`.toLowerCase().includes(term))
    : data;
  const unread = data.filter((c) => c.unread > 0).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-slate-100 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            aria-label="Search owners"
            placeholder="Search owner or barangay…"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <p className="mt-2 text-[12px] text-slate-500">
          {data.length} conversation{data.length === 1 ? '' : 's'}
          {unread ? ` · ${unread} with new messages` : ''} · replies are signed as the City Veterinary Office
        </p>
      </div>
      <div className="nav-scroll min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 && <EmptyState>No owner uses the owner app yet.</EmptyState>}
        {rows.map((c) => (
          <button
            key={c.ownerId}
            type="button"
            onClick={() => onSelect(c.ownerId)}
            className="mx-1.5 my-0.5 flex w-[calc(100%-12px)] items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100"
          >
            <Avatar name={c.fullName} size={48} />
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-2">
                <b
                  className={cn(
                    'min-w-0 truncate text-[15px]',
                    c.unread ? 'text-slate-900' : 'text-slate-800',
                  )}
                >
                  {c.fullName}
                </b>
                <span className="flex shrink-0 items-center gap-1.5">
                  {c.lastAt && <span className="text-[12px] text-slate-500">{fmtDate(c.lastAt)}</span>}
                  {c.unread > 0 && (
                    <span
                      aria-label={`${c.unread} new`}
                      className="h-2.5 w-2.5 rounded-full bg-brand-strong"
                    />
                  )}
                </span>
              </span>
              <span
                className={cn(
                  'mt-0.5 block truncate text-[13.5px]',
                  c.unread ? 'font-semibold text-slate-900' : 'text-slate-500',
                )}
              >
                {c.last
                  ? `${c.last.fromOwner ? '' : 'You: '}${c.last.text}`
                  : `${c.barangay} · no messages yet`}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Old links (/messages?owner=…) open the floating Messages window over the page you came from. */
export function MessagesPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const ownerId = Number(params.get('owner')) || null;
  useEffect(() => {
    openMessages(ownerId);
    navigate(ownerId ? `/owners/${ownerId}` : '/', { replace: true });
  }, [ownerId, navigate]);
  return null;
}

function ThreadPanel({ ownerId, onBack }: { ownerId: number; onBack: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useApi<Thread>(`/api/messages/${ownerId}`, {
    refetchInterval: 20_000,
  });
  // Opening the conversation marks it read: refresh the list and the menu badge.
  useEffect(() => {
    if (data) {
      void qc.invalidateQueries({ queryKey: ['/api/messages'] });
      void qc.invalidateQueries({ queryKey: ['/api/messages/summary'] });
    }
  }, [data, qc]);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const o = data.owner;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ChatHeader
        name={o.fullName}
        back={<BackButton onClick={onBack} label="Back to the conversations" className="-ml-1" />}
        sub={
          <>
            {o.status === 'PENDING' ? 'Not verified yet · ' : ''}
            {o.barangay}
            {o.contact ? ` · ${o.contact}` : ''}
          </>
        }
        action={
          <Link
            to={`/owners/${o.id}`}
            onClick={() => closeMessages()}
            aria-label="Open the owner record"
            title="Owner record"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-brand-strong hover:bg-slate-100"
          >
            <ExternalLink className="h-[18px] w-[18px]" />
          </Link>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col">
        <MessageThread
          me="office"
          otherName={o.fullName}
          items={data.items}
          disabled={
            o.account ? undefined : 'This owner has no owner-app login, so they cannot read messages.'
          }
          onSend={async (text, files) => {
            try {
              const photoKeys = await Promise.all(files.map((f) => uploadFile(f, f.name, 'messages')));
              await api.post(`/api/messages/${ownerId}`, { text, photoKeys });
              await refetch();
              return true;
            } catch (x) {
              toast.error(x instanceof Error ? x.message : 'Could not send. Try again.');
              return false;
            }
          }}
        />
      </div>
    </div>
  );
}
