import { CheckCircle2, ScanLine } from 'lucide-react';
import { forwardRef, type InputHTMLAttributes } from 'react';
import { fmtChip, normalizeChip } from '@livestock/shared';
import { cn } from '@/lib/utils';
import { Input } from './ui';

/**
 * A box for a 15-digit RFID chip number. A reader works like a keyboard: it types the number and
 * presses Enter. Enter here does not submit the form (it would save before the rest is filled in).
 */
export const ChipInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & {
    /** What is typed so far (for the check line under the box). */
    current?: string | null;
    showCheck?: boolean;
  }
>(({ className, onKeyDown, showCheck = true, current, ...props }, ref) => {
  const n = normalizeChip(current);
  const digits = String(current ?? '').replace(/\D/g, '').length;
  return (
    <div>
      <div className="relative">
        <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input
          ref={ref}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Scan or type the 15-digit number"
          className={cn('pl-9 font-mono tracking-wide', className)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
            onKeyDown?.(e);
          }}
          {...props}
        />
      </div>
      {showCheck && digits > 0 && (
        <p
          className={cn(
            'mt-1 flex items-center gap-1 text-[12.5px]',
            n ? 'text-brand-strong' : 'text-slate-500',
          )}
        >
          {n ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" /> {fmtChip(n)}
              {n.startsWith('608') ? ' · Philippines' : ''}
            </>
          ) : (
            `${digits} of 15 digits`
          )}
        </p>
      )}
    </div>
  );
});
ChipInput.displayName = 'ChipInput';
