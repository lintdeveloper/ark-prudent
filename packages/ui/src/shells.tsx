import { IconInfo, IconMenu } from './icons.js';
import type { ReactNode } from 'react';
import { Logo } from './layout.js';
import { EnvironmentBadge } from './status.js';

/**
 * Signing in, accepting an invitation and resetting a password: a quiet brand panel on the left and
 * the form on a white panel. The brand panel is dropped on small screens.
 */
export function AuthLayout({
  portalName,
  environment,
  children,
}: {
  portalName: string;
  environment: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[40%_1fr]">
      <aside className="hidden flex-col justify-between bg-brand-inverse p-12 lg:flex">
        <span className="text-heading-md text-static-white">ARK Prudent</span>
        <div className="flex max-w-md flex-col gap-8">
          <p className="text-display-xl text-static-white">
            Independent monitoring for trade and commodity finance.
          </p>
          <ol className="flex flex-col gap-5 border-l-2 border-brand-bold pl-5">
            {[
              ['Visited', 'A Prudent analyst inspects the stock and records what is there.'],
              ['Verified', 'A second person, who did not write the report, checks it.'],
              ['Published', 'Only then does it reach the investor and the investee.'],
            ].map(([step, text]) => (
              <li key={step} className="flex flex-col gap-0.5">
                <span className="text-label-base-semibold text-static-white">{step}</span>
                <span className="text-body-sm-normal text-static-white opacity-75">{text}</span>
              </li>
            ))}
          </ol>
        </div>
        <span className="text-label-sm-normal text-static-white opacity-60">{portalName}</span>
      </aside>
      <div className="flex min-w-0 flex-col bg-surface-flat">
        <header className="flex items-center justify-between gap-4 px-6 pt-8 md:px-12">
          <Logo portalName={portalName} />
          <EnvironmentBadge environment={environment} />
        </header>
        <main className="flex flex-1 flex-col items-center px-6 pt-10 pb-16 md:px-12 lg:pt-24">
          <div className="flex w-full max-w-sm flex-col gap-6">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function AuthHeading({ title, description }: { title: ReactNode; description?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-display-lg text-surface-bold">{title}</h1>
      {description ? <p className="text-body-base-normal text-surface-subtle">{description}</p> : null}
    </div>
  );
}

/**
 * The signed-in frame. One screen tall and never scrolling itself: the sidebar and the top bar keep
 * their place and only the white content panel scrolls, so its rounded top edge stays put.
 *
 * - The sidebar is grouped navigation (NavSection), with the person's account at the foot. It
 *   collapses to a 56px icon rail. The icon of every link sits in a fixed 36px cell — the rail's
 *   inner width — so nothing moves sideways while the width animates; only the words fade.
 * - The top bar carries the collapse toggle, the page's place (a title, and a crumb on a record),
 *   and the environment.
 * - A sample-data strip runs across the very top while the portal shows the sample book.
 *
 * The collapsed state is a `data-sidebar` attribute on the root, styled through the `rail:` variant
 * (theme.css), so the server renders the right width first time from a cookie and the client toggle
 * only flips the attribute.
 */
export function AppShell({
  portalName,
  environment,
  sampleData = false,
  collapsed = false,
  sidebarToggle,
  title,
  nav,
  account,
  children,
}: {
  portalName: string;
  environment: string;
  /** True when the portal shows the sample book, not the API's data. */
  sampleData?: boolean;
  /** Render the sidebar as an icon rail. */
  collapsed?: boolean;
  /** The control that collapses and expands the sidebar. */
  sidebarToggle?: ReactNode;
  /** Where the person is: the top bar's title (the portal renders it, so it can follow the URL). */
  title?: ReactNode;
  /** The navigation, as NavSection blocks (the portal renders the links, so it can mark the current one). */
  nav: ReactNode;
  /** Who is signed in, and the way to sign out. */
  account: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-sidebar={collapsed ? 'collapsed' : 'expanded'}
      className="flex min-h-screen flex-col bg-cream-faint md:h-screen"
    >
      {sampleData ? (
        <p className="flex shrink-0 items-center justify-center gap-2 bg-info-bold px-4 py-2 text-center text-label-sm-medium text-static-white">
          <IconInfo size={16} weight="fill" aria-hidden />
          You are viewing a sample book. Changes are shared by all three portals and are not real.
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <aside className="relative z-20 hidden w-60 shrink-0 flex-col px-2.5 transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex rail:w-14">
          <div className="shrink-0 overflow-hidden pt-3 pb-3">
            <Logo portalName={portalName} />
          </div>
          <nav
            aria-label="Main"
            className="flex min-h-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto pt-3"
          >
            {nav}
          </nav>
          <div className="shrink-0 pt-2 pb-2.5">{account}</div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-13 shrink-0 items-center gap-2 px-3 md:pr-6 md:pl-0">
            <details className="relative md:hidden">
              <summary className="flex size-8 cursor-pointer list-none items-center justify-center rounded-lg text-surface-subtle hover:bg-cream-subtle">
                <IconMenu size={20} aria-label="Menu" />
              </summary>
              <div className="absolute left-0 z-30 mt-2 flex w-64 flex-col gap-4 rounded-xl border border-surface-subtle bg-cream-faint p-2.5 shadow-lg">
                <nav aria-label="Main" className="flex flex-col gap-4">
                  {nav}
                </nav>
                <div className="border-t border-surface-subtle pt-2">{account}</div>
              </div>
            </details>
            <span className="hidden md:contents">{sidebarToggle}</span>
            <TopBarDivider />
            <div className="flex min-w-0 flex-1 items-center">{title}</div>
            <EnvironmentBadge environment={environment} />
          </header>
          <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-surface-subtle bg-surface-flat md:rounded-tl-lg md:border-l">
            <div className="flex w-full flex-col gap-6 p-4 md:p-6">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}

function TopBarDivider() {
  return <span aria-hidden className="h-4 shrink-0 border-r border-surface-subtle" />;
}

/**
 * A group of links in the sidebar, with its heading. On the rail the heading closes up (its height
 * goes with it, so no gap is left behind) and a hairline marks the break between groups instead.
 */
export function NavSection({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="relative flex flex-col">
      {label ? (
        <>
          <span
            aria-hidden
            className="absolute inset-x-0 -top-3 border-t border-input-faint opacity-0 transition-opacity motion-reduce:transition-none rail:opacity-100"
          />
          <div className="grid grid-rows-[1fr] transition-[grid-template-rows] motion-reduce:transition-none rail:grid-rows-[0fr]">
            <div className="min-h-0 overflow-hidden">
              <p className="pb-1.5 pl-2 text-label-base-medium whitespace-nowrap text-surface-muted transition-opacity rail:opacity-0">
                {label}
              </p>
            </div>
          </div>
        </>
      ) : null}
      <ul className="flex flex-col gap-px">{children}</ul>
    </div>
  );
}

/**
 * The classes a sidebar link is made of, for the portal's client NavLink. The current page is a white
 * chip in the brand colour, and its icon fills in.
 */
export const NAV_LINK_CLASSES = {
  base: 'flex h-8 items-center overflow-hidden rounded-lg text-label-base-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand',
  /** The 36px cell the icon sits in: the rail's inner width, so the icon never moves. */
  icon: 'grid size-9 shrink-0 place-items-center',
  /** The link's words: faded out on the rail, but still read by a screen reader. */
  label: 'truncate pr-3 pl-1 transition-opacity rail:opacity-0',
  idle: 'text-surface-subtle hover:bg-cream-subtle hover:text-surface-bold',
  active: 'bg-surface-flat text-brand-bold shadow-sm',
} as const;
