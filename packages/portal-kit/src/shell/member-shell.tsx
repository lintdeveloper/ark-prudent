import { AppShell, IconAlerts, IconSignOut, NavSection, type Icon } from '@ark-prudent/ui';
import { cookies } from 'next/headers.js';
import { Suspense, type ReactNode } from 'react';
import { AccountMenu, FormMemory, NavLink, ShellTitle, SidebarToggle } from '../client/index.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import { roleLabel } from '../lib/roles.js';
import { requireMember } from '../server/member.js';
import { SIDEBAR_COOKIE } from '../lib/constants.js';

/** A portal's navigation, as data: the sidebar and the top bar's title are both built from it. */
export type PortalNav = ReadonlyArray<{
  /** The group's heading; the first group usually has none. */
  label?: string;
  items: ReadonlyArray<{ href: string; label: string; icon: Icon }>;
}>;

/**
 * The signed-in frame for one portal. Admission happens here (requireMember redirects anyone who
 * does not belong), so every page under a portal's (app) layout is protected by construction.
 */
export async function MemberShell({
  portal,
  nav,
  children,
}: {
  portal: PortalId;
  nav: PortalNav;
  children: ReactNode;
}) {
  const { me, env, viewer } = await requireMember(portal);
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  const initials = me.user.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  const detail = viewer.type === 'prudent' ? roleLabel(me.role) : me.organization.name;

  const links = nav.map((section, i) => (
    <NavSection key={section.label ?? i} label={section.label}>
      {section.items.map(({ href, label, icon: I }) => (
        <NavLink
          key={href}
          href={href}
          icon={<I size={20} weight="duotone" />}
          activeIcon={<I size={20} weight="fill" />}
        >
          {label}
        </NavLink>
      ))}
    </NavSection>
  ));

  const account = (
    <AccountMenu name={me.user.displayName} detail={detail} initials={initials}>
      <dl className="flex flex-col gap-2 px-2.5 pt-1.5 pb-2.5 text-body-sm-normal">
        <div className="flex justify-between gap-3">
          <dt className="text-surface-subtle">Organisation</dt>
          <dd className="truncate text-surface-bold">{me.organization.name}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-surface-subtle">Role</dt>
          <dd className="truncate text-surface-bold">{roleLabel(me.role)}</dd>
        </div>
      </dl>
      <a
        href="/notifications"
        role="menuitem"
        className="flex w-full items-center gap-2 rounded-lg border-t border-surface-faint px-2.5 py-2 text-label-base-medium text-surface-bold outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-brand"
      >
        <IconAlerts size={18} aria-hidden />
        Notifications
      </a>
      <form method="post" action="/auth/sign-out" className="border-t border-surface-faint pt-1.5">
        <button
          type="submit"
          role="menuitem"
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-label-base-medium text-negative-bold outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-brand"
        >
          <IconSignOut size={18} aria-hidden />
          Sign out
        </button>
      </form>
    </AccountMenu>
  );

  return (
    <AppShell
      portalName={PORTALS[portal].name}
      environment={env.APP_ENV}
      collapsed={collapsed}
      sidebarToggle={<SidebarToggle collapsed={collapsed} />}
      title={<ShellTitle items={nav.flatMap((s) => s.items.map(({ href, label }) => ({ href, label })))} />}
      nav={links}
      account={account}
    >
      <Suspense fallback={null}>
        <FormMemory />
      </Suspense>
      {children}
    </AppShell>
  );
}
