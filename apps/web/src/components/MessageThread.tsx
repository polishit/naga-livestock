import { Building2, ImagePlus, Send, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { MAX_PHOTO_MB, fmtDate, fmtDateTime } from '@livestock/shared';
import { cn } from '@/lib/utils';

/**
 * The Messages thread between a livestock owner and the City Veterinary Office, used by both sides:
 * chat bubbles for messages, and small cards for the owner's transactions (what the owner sent and
 * what the office decided), in date order.
 */
export type ThreadItem =
  | {
      kind: 'message';
      id: number;
      at: string;
      fromOwner: boolean;
      by: string;
      text: string;
      photos: { key: string; url: string }[];
      read: boolean;
    }
  | {
      kind: 'event';
      key: string;
      at: string;
      side: 'owner' | 'office';
      title: string;
      body?: string | null;
      link?: string | null;
    };

/** Initials for an avatar circle. */
const initialsOf = (n: string) =>
  n
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** A round avatar: initials, or an icon. */
export function Avatar({ name, icon, size = 36 }: { name: string; icon?: ReactNode; size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-dark text-[12px] font-semibold text-white"
    >
      {icon ?? initialsOf(name)}
    </span>
  );
}

/** The top bar of a chat: avatar, name and a short line below, with an optional button. */
export function ChatHeader({
  name,
  sub,
  icon,
  action,
  back,
}: {
  name: string;
  sub?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-3 py-2.5">
      {back}
      <Avatar name={name} icon={icon} size={40} />
      <span className="min-w-0 flex-1 leading-tight">
        <b className="block truncate text-[15.5px] font-semibold text-slate-900">{name}</b>
        {sub && <span className="block truncate text-[12.5px] text-slate-500">{sub}</span>}
      </span>
      {action}
    </header>
  );
}

/** Minutes between two messages after which a time stamp is shown between them. */
const GAP_MINUTES = 20;
const timeOf = (iso: string) => fmtDateTime(iso).replace(/^.*?(\d{1,2}:\d{2}\s?[AP]M)$/i, '$1');
const stampOf = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? `Today ${timeOf(iso)}` : `${fmtDate(iso)} · ${timeOf(iso)}`;
};

/**
 * A chat laid out like Messenger: bubbles grouped by sender, your messages on the right in green,
 * theirs on the left in grey with their avatar on the last bubble of a group, time stamps only when
 * time has passed, and "Seen" under your last message once it is read.
 */
export function MessageThread({
  items,
  /** Whose screen this is: their own messages are on the right */
  me,
  onSend,
  disabled,
  big,
  otherName,
}: {
  items: ThreadItem[];
  me: 'owner' | 'office';
  onSend: (text: string, files: File[]) => Promise<boolean>;
  disabled?: string;
  /** Larger text and buttons (owner app) */
  big?: boolean;
  /** The other person's name, for their avatar */
  otherName?: string;
}) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const previews = useObjectUrls(files);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [items.length]);
  // The text box grows with the message (up to a few lines).
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);
  const send = async () => {
    if (!text.trim() && !files.length) return;
    setBusy(true);
    const ok = await onSend(text.trim(), files);
    setBusy(false);
    if (ok) {
      setText('');
      setFiles([]);
    }
  };
  const isMine = (it: ThreadItem) => it.kind === 'message' && it.fromOwner === (me === 'owner');
  const lastMine = [...items].reverse().find((it) => isMine(it));
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4" aria-live="polite">
        {items.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-center">
            <Avatar name={otherName ?? 'Office'} size={64} />
            <b className="text-[16px] text-slate-800">{otherName ?? 'Start the conversation'}</b>
            <p className="max-w-xs text-[14px] text-slate-500">No messages yet. Write below to say hello.</p>
          </div>
        )}
        {items.map((it, i) => {
          const prev = items[i - 1];
          const next = items[i + 1];
          const gap = !prev || new Date(it.at).getTime() - new Date(prev.at).getTime() > GAP_MINUTES * 60_000;
          const stamp = gap ? (
            <div className="py-2 text-center text-[11.5px] font-medium text-slate-400">{stampOf(it.at)}</div>
          ) : null;
          if (it.kind === 'event')
            return (
              <div key={it.key}>
                {stamp}
                <EventCard e={it} big={big} />
              </div>
            );
          const mine = isMine(it);
          const sameSender = (x?: ThreadItem) =>
            !!x && x.kind === 'message' && isMine(x) === mine && (mine || x.by === it.by);
          const nextGap =
            !next || new Date(next.at).getTime() - new Date(it.at).getTime() > GAP_MINUTES * 60_000;
          const first = gap || !sameSender(prev);
          const last = nextGap || !sameSender(next);
          return (
            <div key={`m${it.id}`} className={cn(first ? 'mt-2' : 'mt-0.5')}>
              {stamp}
              {!mine && first && me === 'office' && (
                <div className="mb-0.5 ml-11 text-[11.5px] text-slate-500">{it.by}</div>
              )}
              <div className={cn('flex items-end gap-2', mine ? 'justify-end' : 'justify-start')}>
                {!mine && (
                  <span className="w-8 shrink-0">
                    {last && <Avatar name={otherName ?? it.by} size={28} />}
                  </span>
                )}
                <div
                  title={`${fmtDateTime(it.at)}${mine && me === 'office' ? ` · ${it.by}` : ''}`}
                  className={cn(
                    'max-w-[78%] px-3.5 py-2 sm:max-w-[65%]',
                    'rounded-[20px]',
                    mine ? 'bg-brand-strong text-white' : 'bg-slate-100 text-slate-900',
                    mine && !first && 'rounded-tr-md',
                    mine && !last && 'rounded-br-md',
                    !mine && !first && 'rounded-tl-md',
                    !mine && !last && 'rounded-bl-md',
                  )}
                >
                  {it.text && (
                    <p
                      className={cn(
                        'whitespace-pre-line break-words leading-snug',
                        big ? 'text-[16px]' : 'text-[15px]',
                      )}
                    >
                      {it.text}
                    </p>
                  )}
                  {it.photos.length > 0 && (
                    <div className={cn('flex flex-wrap gap-1.5', it.text && 'mt-1.5')}>
                      {it.photos.map((p) => (
                        <a key={p.key} href={p.url} target="_blank" rel="noreferrer">
                          <img
                            src={p.url}
                            alt="Attached photo"
                            className="h-32 w-32 rounded-xl object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              {mine && it === lastMine && (
                <div className="mt-0.5 pr-1 text-right text-[11.5px] text-slate-400">
                  {it.read ? 'Seen' : 'Sent'} · {timeOf(it.at)}
                  {me === 'office' ? ` · ${it.by}` : ''}
                </div>
              )}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {disabled ? (
        <p className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-center text-[14px] text-slate-600">
          {disabled}
        </p>
      ) : (
        <div className="border-t border-slate-100 bg-white px-2 pb-2 pt-2 sm:px-3">
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2 px-1">
              {previews.map((u, i) => (
                <span key={u} className="relative">
                  <img src={u} alt={`Photo ${i + 1} to send`} className="h-16 w-16 rounded-xl object-cover" />
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                    className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-0.5 text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              aria-label="Attach photos"
              title="Attach photos"
              onClick={() => fileRef.current?.click()}
              className={cn(
                'flex shrink-0 items-center justify-center rounded-full text-brand-strong hover:bg-brand-light',
                big ? 'h-12 w-12' : 'h-10 w-10',
              )}
            >
              <ImagePlus className="h-[22px] w-[22px]" />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                const ok = picked.filter((f) => f.size <= MAX_PHOTO_MB * 1024 * 1024);
                if (ok.length < picked.length)
                  toast.error(`Each photo must be ${MAX_PHOTO_MB} MB or smaller.`);
                setFiles([...files, ...ok].slice(0, 5));
              }}
            />
            <textarea
              ref={area}
              aria-label="Message"
              rows={1}
              value={text}
              placeholder="Aa"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !big) {
                  e.preventDefault();
                  void send();
                }
              }}
              className={cn(
                'min-h-0 flex-1 resize-none rounded-[22px] border-0 bg-slate-100 px-4 py-2.5 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/30',
                big ? 'text-[16px]' : 'text-[15px]',
              )}
            />
            <button
              type="button"
              aria-label="Send"
              disabled={busy || (!text.trim() && !files.length)}
              onClick={() => void send()}
              className={cn(
                'flex shrink-0 items-center justify-center rounded-full text-brand-strong hover:bg-brand-light disabled:text-slate-300 disabled:hover:bg-transparent',
                big ? 'h-12 w-12' : 'h-10 w-10',
              )}
            >
              <Send className="h-[22px] w-[22px]" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function EventCard({ e, big }: { e: Extract<ThreadItem, { kind: 'event' }>; big?: boolean }) {
  const office = e.side === 'office';
  const inner = (
    <div
      className={cn(
        'mx-auto my-2 flex max-w-[90%] items-start gap-2.5 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-left shadow-sm sm:max-w-[75%]',
        e.link && 'hover:border-slate-300',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
          office ? 'bg-brand-light text-brand-dark' : 'bg-slate-100 text-slate-600',
        )}
      >
        {office ? <Building2 className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}
      </span>
      <span className="min-w-0">
        <span className={cn('block font-semibold text-slate-900', big ? 'text-[15px]' : 'text-[13.5px]')}>
          {e.title}
        </span>
        {e.body && (
          <span
            className={cn(
              'line-clamp-3 block whitespace-pre-line text-slate-600',
              big ? 'text-[14px]' : 'text-[13px]',
            )}
          >
            {e.body}
          </span>
        )}
      </span>
    </div>
  );
  return e.link ? (
    <Link to={e.link} className="block">
      {inner}
    </Link>
  ) : (
    inner
  );
}

function useObjectUrls(files: File[]) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const u = files.map((f) => URL.createObjectURL(f));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);
  return urls;
}
