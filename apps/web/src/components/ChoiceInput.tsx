import { useEffect, useState } from 'react';
import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { useApi } from '@/lib/hooks';
import { Input, Select } from './ui';

const OTHER = '__other';

/**
 * A drop-down of the usual answers, with "Other (type it)" that opens a text box. The value is
 * plain text, so records with any earlier free-text answer still show (as "Other").
 */
export function ChoiceInput({
  value,
  onChange,
  options,
  id,
  placeholder = 'Select…',
  otherLabel = 'Other (type it)',
  invalid,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  id?: string;
  placeholder?: string;
  otherLabel?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** Extra classes for the drop-down and the text box (e.g. bigger controls in the owner app) */
  className?: string;
  'aria-label'?: string;
}) {
  // Older records may differ only in capitals ("healthy"): they still match the listed answer.
  const match = options.find((o) => o.toLowerCase() === value.trim().toLowerCase());
  const listed = !!match;
  const [typing, setTyping] = useState(!!value && !listed);
  useEffect(() => {
    if (value && !options.some((o) => o.toLowerCase() === value.trim().toLowerCase())) setTyping(true);
    if (!value && typing && disabled) setTyping(false);
  }, [value, options, typing, disabled]);
  return (
    <div className="space-y-1.5">
      <Select
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        disabled={disabled}
        className={className}
        value={typing ? OTHER : (match ?? value)}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setTyping(true);
            onChange('');
          } else {
            setTyping(false);
            onChange(e.target.value);
          }
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
        <option value={OTHER}>{otherLabel}</option>
      </Select>
      {typing && (
        <Input
          aria-label={ariaLabel ? `${ariaLabel} (other)` : 'Other (type it)'}
          aria-invalid={invalid}
          disabled={disabled}
          className={className}
          value={value}
          autoFocus={!value}
          placeholder="Type it here"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

/** ChoiceInput bound to a react-hook-form field. */
export function FormChoice<T extends FieldValues>({
  form,
  name,
  ...rest
}: {
  form: UseFormReturn<T>;
  name: Path<T>;
} & Omit<Parameters<typeof ChoiceInput>[0], 'value' | 'onChange'>) {
  const value = (form.watch(name) as string | null | undefined) ?? '';
  return (
    <ChoiceInput
      {...rest}
      value={value}
      onChange={(v) => form.setValue(name, v as never, { shouldDirty: true, shouldValidate: false })}
    />
  );
}

/** The names of the office's active staff, for "Done by", "Visited by" and similar fields. */
export function useStaffNames(): string[] {
  const { data } = useApi<{ inspectors: { id: number; name: string }[] }>('/api/lookups');
  return (data?.inspectors ?? []).map((u) => u.name).filter(Boolean);
}
