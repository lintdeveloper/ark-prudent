import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx } from './cx.js';

const CONTROL =
  'w-full rounded-lg border border-input-subtle bg-input-flat px-3 text-body-base-normal text-surface-bold placeholder:text-surface-muted outline-none transition-colors hover:border-input-bold focus:border-brand-bold focus:ring-2 focus:ring-brand disabled:bg-input-flat-disabled disabled:text-surface-faint-disabled aria-[invalid=true]:border-negative-bold';

type Common = { label: string; name: string; hint?: ReactNode; error?: string; className?: string };

function FieldFrame({
  id,
  label,
  hint,
  error,
  className,
  children,
}: Omit<Common, 'name'> & { id: string; children: ReactNode }) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-label-base-medium text-surface-bold">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-body-sm-normal text-negative-bold">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-body-sm-normal text-surface-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, hint: unknown, error: unknown) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

export type TextFieldProps = Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'name' | 'className'>;

export function TextField({ label, name, hint, error, className, id, ...input }: TextFieldProps) {
  const fieldId = id ?? `field-${name}`;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error} className={className}>
      <input
        id={fieldId}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        className={cx(CONTROL, 'h-10')}
        {...input}
      />
    </FieldFrame>
  );
}

export type TextAreaFieldProps = Common &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'name' | 'className'>;

export function TextAreaField({
  label,
  name,
  hint,
  error,
  className,
  id,
  rows = 4,
  ...input
}: TextAreaFieldProps) {
  const fieldId = id ?? `field-${name}`;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error} className={className}>
      <textarea
        id={fieldId}
        name={name}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        className={cx(CONTROL, 'py-2')}
        {...input}
      />
    </FieldFrame>
  );
}

export type SelectFieldProps = Common &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'name' | 'className'> & {
    options: ReadonlyArray<{ value: string; label: string }>;
    placeholder?: string;
  };

export function SelectField({
  label,
  name,
  hint,
  error,
  className,
  id,
  options,
  placeholder,
  ...select
}: SelectFieldProps) {
  const fieldId = id ?? `field-${name}`;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error} className={className}>
      <select
        id={fieldId}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        className={cx(CONTROL, 'h-10')}
        {...select}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}
