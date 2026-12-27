'use client';

import {
  IconCaretRight,
  IconCaretUpDown,
  IconCheck,
  IconCopy,
  IconSidebar,
  NAV_LINK_CLASSES,
  cx,
} from '@ark-prudent/ui';
import NextLink from 'next/link.js';
import { usePathname, useSearchParams } from 'next/navigation.js';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SIDEBAR_COOKIE } from '../lib/constants.js';
import {
  type FieldLike,
  followingMin,
  memoryKey,
  parseRemembered,
  restore,
  snapshot,
} from './form-memory.js';

// next/link is CommonJS: imported from an ES module, its component sits on `.default`.
const Link = NextLink.default;

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-brand';

function isCurrent(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * A sidebar link that knows whether it is the current page (or a page beneath it). Two icons come
 * in — the quiet one and the filled one for the current page — because an icon component cannot
 * cross from the server to the client, but a rendered icon can.
 */
export function NavLink({
  href,
  icon,
  activeIcon,
  children,
}: {
  href: string;
  icon?: ReactNode;
  activeIcon?: ReactNode;
  children: string;
}) {
  const active = isCurrent(usePathname(), href);
  return (
    <li>
      <Link
        href={href}
        title={children}
        aria-current={active ? 'page' : undefined}
        className={cx(NAV_LINK_CLASSES.base, active ? NAV_LINK_CLASSES.active : NAV_LINK_CLASSES.idle)}
      >
        <span className={NAV_LINK_CLASSES.icon}>{active ? (activeIcon ?? icon) : icon}</span>
        <span className={NAV_LINK_CLASSES.label}>{children}</span>
      </Link>
    </li>
  );
}

// ── the crumb a record page adds to the top bar ──────────────────────────────────────────────────

let crumb: string | null = null;
const crumbListeners = new Set<() => void>();
function setCrumb(next: string | null) {
  crumb = next;
  crumbListeners.forEach((l) => l());
}
function subscribeCrumb(listener: () => void) {
  crumbListeners.add(listener);
  return () => crumbListeners.delete(listener);
}

/**
 * Names the record a page shows ("TX-ALPHA-SESAME") in the top bar, after the section. Renders
 * nothing where it is placed; the layout cannot know a record's name, so the page tells it.
 */
export function PageCrumb({ label }: { label: string }) {
  useEffect(() => {
    setCrumb(label);
    return () => setCrumb(null);
  }, [label]);
  return null;
}

/**
 * The top bar's title: the section the URL is in, from the same list the sidebar is built from. On a
 * page beneath a section the section becomes the way back, and the page's crumb follows it.
 */
export function ShellTitle({ items }: { items: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const current = useSyncExternalStore(
    subscribeCrumb,
    () => crumb,
    () => null,
  );
  const section = items
    .filter((i) => isCurrent(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (!section) return null;
  const onSection = pathname === section.href;
  return (
    <p className="flex min-w-0 items-center gap-2 text-heading-md text-surface-bold">
      {onSection ? (
        <span className="truncate">{section.label}</span>
      ) : (
        <>
          <Link
            href={section.href}
            className={cx('shrink-0 rounded-sm underline-offset-4 hover:underline', FOCUS)}
          >
            {section.label}
          </Link>
          {current ? (
            <>
              <IconCaretRight size={14} aria-hidden className="shrink-0 text-surface-subtle" />
              <span className="min-w-0 truncate text-label-base-medium text-surface-subtle">{current}</span>
            </>
          ) : null}
        </>
      )}
    </p>
  );
}

// ── sidebar ──────────────────────────────────────────────────────────────────────────────────────

function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Collapses the sidebar to an icon rail and back. Also on the "[" key, as in Linear, unless the
 * person is typing. It flips `data-sidebar` on the shell and saves the choice for a year.
 */
export function SidebarToggle({ collapsed: initial }: { collapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initial);

  const toggle = useCallback(() => {
    setCollapsed((was) => {
      const next = !was;
      document.querySelector('[data-sidebar]')?.setAttribute('data-sidebar', next ? 'collapsed' : 'expanded');
      document.cookie = `${SIDEBAR_COOKIE}=${next ? 'collapsed' : 'expanded'}; path=/; max-age=31536000; samesite=lax`;
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey || typingInto(e.target)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      aria-expanded={!collapsed}
      aria-keyshortcuts="["
      title={`${label}  [`}
      className={cx(
        'flex size-8 shrink-0 items-center justify-center rounded-lg text-surface-subtle transition-colors hover:bg-cream-subtle hover:text-surface-bold',
        FOCUS,
      )}
    >
      <IconSidebar size={20} weight="duotone" mirrored={collapsed} />
    </button>
  );
}

/**
 * The person at the foot of the sidebar: who they are, and a menu that opens upwards with the rest
 * (sign out among it). Closes on a click elsewhere and on Escape, and hands focus back.
 */
export function AccountMenu({
  name,
  detail,
  initials,
  children,
}: {
  name: string;
  detail: string;
  initials: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && e.target instanceof Node && !root.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={name}
        className={cx(
          'flex h-11 w-full items-center overflow-hidden rounded-lg bg-cream-subtle text-left transition-colors hover:bg-cream-muted',
          FOCUS,
        )}
      >
        <span className="grid size-9 shrink-0 place-items-center">
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-full bg-brand-bold text-label-xs-semibold text-static-white"
          >
            {initials}
          </span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col pl-1 transition-opacity rail:opacity-0">
          <span className="truncate text-label-base-medium text-surface-bold" data-testid="member-name">
            {name}
          </span>
          <span className="truncate text-label-xs-normal text-surface-subtle">{detail}</span>
        </span>
        <IconCaretUpDown
          size={16}
          aria-hidden
          className="mr-2 shrink-0 text-surface-subtle transition-opacity rail:opacity-0"
        />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Account"
          className="absolute bottom-full left-0 z-30 mb-2 w-64 rounded-xl border border-surface-subtle bg-surface-flat p-1.5 shadow-lg"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** A copy control for an identifier chip. Says so when it has copied, for a screen reader too. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={label}
      title={copied ? 'Copied' : label}
      onClick={() => {
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
      className={cx(
        'grid size-6 shrink-0 place-items-center border-l border-surface-subtle bg-surface-flat text-surface-subtle hover:text-surface-bold',
        FOCUS,
        'focus-visible:ring-inset',
      )}
    >
      {copied ? (
        <IconCheck size={14} weight="bold" aria-hidden className="icon-success-subtle" />
      ) : (
        <IconCopy size={14} aria-hidden />
      )}
      <span role="status" className="sr-only">
        {copied ? 'Copied' : ''}
      </span>
    </button>
  );
}

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const controlsOf = (form: HTMLFormElement): FormControl[] =>
  Array.from(form.elements).filter(
    (el): el is FormControl =>
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement,
  );

const backOf = (form: HTMLFormElement): string | undefined => {
  const back = form.elements.namedItem('back');
  return back instanceof HTMLInputElement && back.value ? back.value : undefined;
};

/** A date input marked `data-min-from="<field>"` cannot be set before that field's date. */
function followDates(form: HTMLFormElement) {
  for (const el of form.querySelectorAll<HTMLInputElement>('input[data-min-from]')) {
    const from = form.elements.namedItem(el.dataset.minFrom ?? '');
    el.min = (from instanceof HTMLInputElement && followingMin(from.value)) || '';
  }
}

/**
 * Mounted once in the member shell. It keeps a form's fields as it is submitted and puts them back
 * when the action refuses it and the page returns with `?error=` (form-memory.ts), and keeps an end
 * date from being picked before its start. Both are conveniences over rules the server enforces.
 */
export function FormMemory() {
  const pathname = usePathname();
  const error = useSearchParams().get('error');

  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      const back = backOf(form);
      if (!back) return;
      try {
        const kept = snapshot(back, controlsOf(form) as FieldLike[], Date.now());
        sessionStorage.setItem(memoryKey(back), JSON.stringify(kept));
      } catch {
        // Storage full or blocked: the form simply is not kept, as before.
      }
    };
    const onEdit = (e: Event) => {
      const form = (e.target as FormControl | null)?.form;
      if (form) followDates(form);
    };
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    return () => {
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
    };
  }, []);

  useEffect(() => {
    const key = memoryKey(pathname);
    let raw: string | null;
    try {
      raw = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
    } catch {
      return;
    }
    const kept = error ? parseRemembered(raw, pathname, Date.now()) : undefined;
    const apply = () => {
      for (const form of Array.from(document.forms)) {
        if (kept && backOf(form)?.split('?')[0] === pathname) restore(kept, controlsOf(form) as FieldLike[]);
        followDates(form);
      }
    };
    apply();
    // React resets a form once its action settles; fill it again after that, should it land later.
    const frame = requestAnimationFrame(apply);
    const late = window.setTimeout(apply, 150);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(late);
    };
  }, [pathname, error]);

  return null;
}
