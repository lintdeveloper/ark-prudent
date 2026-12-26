import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { cx } from './cx.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BASE =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-not-allowed';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-transparent bg-brand-bold text-static-white hover:bg-brand-bold-hover active:bg-brand-bold-pressed disabled:bg-brand-muted-disabled ring-brand',
  secondary:
    'border-surface-subtle bg-surface-flat text-surface-bold hover:bg-surface-flat-hover active:bg-surface-flat-pressed disabled:text-surface-faint-disabled ring-neutral',
  ghost:
    'border-transparent bg-static-transparent text-surface-subtle hover:bg-surface-subtle-hover active:bg-surface-subtle-pressed disabled:text-surface-faint-disabled ring-neutral',
  danger:
    'border-transparent bg-negative-bold text-static-white hover:bg-negative-bold-hover disabled:bg-negative-muted ring-negative',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-label-sm-medium',
  md: 'h-9 px-4 text-label-base-medium',
  lg: 'h-11 px-5 text-label-lg-medium',
};

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string) {
  return cx(BASE, VARIANTS[variant], SIZES[size], extra);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
};

export function Button({ variant, size, fullWidth, className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses(variant, size, cx(fullWidth && 'w-full', className))}
      {...rest}
    />
  );
}

export type ButtonLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/** A link that looks like a button, for navigation (a button is for actions). */
export function ButtonLink({ variant, size, className, ...rest }: ButtonLinkProps) {
  return <a className={buttonClasses(variant, size, className)} {...rest} />;
}
