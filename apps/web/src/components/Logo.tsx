import { useId } from 'react';
import { cn } from '@/lib/utils';

/**
 * The system's mark: a livestock (cattle) head on a green tile, with a small gold "pulse" badge for
 * health monitoring. Drawn with simple shapes so it stays clear from a 16 px favicon to the login
 * page; the same drawing is /public/favicon.svg and the app icons in /public/icons.
 */
export function LogoGlyph({ className = 'h-6 w-6', tile = false }: { className?: string; tile?: boolean }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3f8a5c" />
          <stop offset="1" stopColor="#1f4a35" />
        </linearGradient>
      </defs>
      {tile && <rect width="64" height="64" rx="16" fill={`url(#${id}g)`} />}
      <g fill="none" stroke="#f4c430" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M23.5 22.5c-5-.2-8.6-3.4-8.8-8.6 3.2 1.6 6.6 2.6 10.4 3.2" />
        <path d="M40.5 22.5c5-.2 8.6-3.4 8.8-8.6-3.2 1.6-6.6 2.6-10.4 3.2" />
      </g>
      <ellipse cx="17.6" cy="27.6" rx="5.4" ry="2.9" transform="rotate(-18 17.6 27.6)" fill="#ffffff" />
      <ellipse cx="46.4" cy="27.6" rx="5.4" ry="2.9" transform="rotate(18 46.4 27.6)" fill="#ffffff" />
      <path
        d="M32 16.5c-6.6 0-10.6 3.4-10.6 8.6 0 3.4 1.2 6.4 2 9.4.6 2.2.6 4 .6 5.6 0 4.4 3.6 7.6 8 7.6s8-3.2 8-7.6c0-1.6 0-3.4.6-5.6.8-3 2-6 2-9.4 0-5.2-4-8.6-10.6-8.6z"
        fill="#ffffff"
      />
      <ellipse cx="32" cy="41.2" rx="6.4" ry="4.6" fill="#d4e8da" />
      <circle cx="29.6" cy="41.4" r="1.15" fill="#1f4a35" />
      <circle cx="34.4" cy="41.4" r="1.15" fill="#1f4a35" />
      <circle cx="27.6" cy="29" r="1.7" fill="#1f4a35" />
      <circle cx="36.4" cy="29" r="1.7" fill="#1f4a35" />
      <circle cx="51" cy="51" r="5.2" fill="#f4c430" stroke="#1f4a35" strokeWidth="2" />
      <path
        d="M48.6 51h1.4l.8-1.8 1.2 3.6.8-1.8h1.4"
        fill="none"
        stroke="#1f4a35"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <LogoGlyph tile className={cn('h-10 w-10 shrink-0 rounded-[10px]', light && 'ring-1 ring-white/25')} />
      {!compact && (
        <div className="leading-tight">
          <div
            className={cn('text-[15px] font-bold tracking-tight', light ? 'text-white' : 'text-sidebar-ink')}
          >
            Naga City Vet
          </div>
          <div className={cn('text-[12px] font-medium', light ? 'text-white/80' : 'text-sidebar-muted')}>
            Livestock Monitoring
          </div>
        </div>
      )}
    </div>
  );
}
