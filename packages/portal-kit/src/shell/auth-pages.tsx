import { PrudentApiError } from '@ark-prudent/api-client';
import { PASSWORD_RULES } from '@ark-prudent/contracts';
import { AuthHeading, AuthLayout, Button, Notice, TextField, buttonClasses } from '@ark-prudent/ui';
import { headers } from 'next/headers.js';
import type { ReactNode } from 'react';
import { portalEnv } from '../server/env.js';
import { pick } from '../lib/pick.js';
import { AUTH_ERRORS, AUTH_NOTICES } from './auth-messages.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import { clientIpFrom, safeReturnTo } from '../auth/request-checks.js';
import { roleLabel, withArticle } from '../lib/roles.js';
import { apiAs } from '../server/member.js';
import { demoPersonas } from '../data/demo/store.js';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type PageProps = { searchParams: SearchParams };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function Messages({ error, notice }: { error?: string; notice?: string }) {
  const e = pick(AUTH_ERRORS, error);
  const n = pick(AUTH_NOTICES, notice);
  return (
    <>
      {e ? (
        <Notice tone="negative" title={e.title}>
          {e.body}
        </Notice>
      ) : null}
      {n ? (
        <Notice tone="success" title={n.title}>
          {n.body}
        </Notice>
      ) : null}
    </>
  );
}

const LINK = 'text-label-base-medium text-link-bold hover:underline';
const PASSWORD_HINT = `At least ${PASSWORD_RULES.min} characters. A short sentence works well.`;

/** The four public pages and their frame, for one portal. Each portal's app/ re-exports them. */
export function authPages(portal: PortalId) {
  const { name } = PORTALS[portal];

  function Frame({ children }: { children: ReactNode }) {
    return (
      <AuthLayout portalName={name} environment={portalEnv().APP_ENV}>
        {children}
      </AuthLayout>
    );
  }

  /** What each Prudent role does, so whoever is trying the portal can pick the right person. */
  const ROLE_HINT: Record<string, string> = {
    prudent_admin: 'Records repayments, drafts and verifies reports',
    prudent_analyst: 'Drafts reports after a site visit',
    prudent_verifier: 'Publishes reports someone else drafted',
  };

  function DemoSignIn({ returnTo, error, notice }: { returnTo: string; error?: string; notice?: string }) {
    const personas = demoPersonas(PORTALS[portal].admits);
    return (
      <Frame>
        <AuthHeading
          title="Sign in"
          description="Choose who to sign in as. This portal runs on a sample book, so there is no password."
        />
        <Messages error={error} notice={notice} />
        <ul
          className="flex flex-col divide-y divide-surface-faint overflow-hidden rounded-xl border border-surface-subtle"
          aria-label="Sample accounts"
        >
          {personas.map((p) => (
            <li key={p.key}>
              <form method="post" action="/auth/sign-in">
                {returnTo !== '/' ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
                <input type="hidden" name="persona" value={p.key} />
                <button
                  type="submit"
                  className="group flex w-full items-center gap-3 bg-surface-flat px-4 py-3 text-left outline-none transition-colors hover:bg-surface-flat-hover focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
                >
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-subtle text-label-sm-medium text-brand-bold"
                  >
                    {p.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-label-base-medium text-surface-bold">{p.name}</span>
                    <span className="truncate text-label-xs-normal text-surface-subtle">
                      {ROLE_HINT[p.role] ?? p.organization}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className="text-label-sm-medium text-surface-faint transition-colors group-hover:text-brand-bold"
                  >
                    →
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      </Frame>
    );
  }

  function DemoUnavailable({ title }: { title: string }) {
    return (
      <Frame>
        <AuthHeading title={title} />
        <Notice tone="info" title="Not available with sample data">
          Emails for invitations and password resets are sent once the portal is connected to the Prudent API.
        </Notice>
        <a href="/sign-in" className={LINK}>
          Back to sign in
        </a>
      </Frame>
    );
  }

  async function SignIn({ searchParams }: PageProps) {
    const q = await searchParams;
    const returnTo = safeReturnTo(one(q.returnTo));
    if (portalEnv().PORTAL_DATA === 'demo')
      return <DemoSignIn returnTo={returnTo} error={one(q.error)} notice={one(q.notice)} />;
    return (
      <Frame>
        <AuthHeading title="Sign in" description={`To the ${name}.`} />
        <Messages error={one(q.error)} notice={one(q.notice)} />
        <form method="post" action="/auth/sign-in" className="flex flex-col gap-4">
          {returnTo !== '/' ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
          <TextField label="Email" name="email" type="email" autoComplete="username" required autoFocus />
          <TextField
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <div className="flex justify-end">
            <a href="/forgot-password" className={LINK}>
              Forgot your password?
            </a>
          </div>
          <Button type="submit" size="lg" fullWidth>
            Sign in
          </Button>
        </form>
        <p className="text-body-sm-normal text-surface-subtle">
          Accounts are created by invitation. If you were expecting one, check your email for the link.
        </p>
      </Frame>
    );
  }

  async function ForgotPassword({ searchParams }: PageProps) {
    if (portalEnv().PORTAL_DATA === 'demo') return <DemoUnavailable title="Reset your password" />;
    const q = await searchParams;
    const sent = one(q.notice) === 'sent';
    return (
      <Frame>
        <AuthHeading
          title="Reset your password"
          description="Enter the email you sign in with. If it has an account, we will send a link to set a new password."
        />
        <Messages error={one(q.error)} notice={one(q.notice)} />
        {sent ? null : (
          <form method="post" action="/auth/forgot-password" className="flex flex-col gap-4">
            <TextField label="Email" name="email" type="email" autoComplete="username" required autoFocus />
            <Button type="submit" size="lg" fullWidth>
              Send reset link
            </Button>
          </form>
        )}
        <a href="/sign-in" className={LINK}>
          Back to sign in
        </a>
      </Frame>
    );
  }

  async function ResetPassword({ searchParams }: PageProps) {
    if (portalEnv().PORTAL_DATA === 'demo') return <DemoUnavailable title="Choose a new password" />;
    const q = await searchParams;
    const token = one(q.token) ?? '';
    return (
      <Frame>
        <AuthHeading
          title="Choose a new password"
          description="Signing in with it ends every other session."
        />
        <Messages error={token ? one(q.error) : 'link_unavailable'} />
        {token ? (
          <form method="post" action="/auth/reset" className="flex flex-col gap-4">
            <input type="hidden" name="token" value={token} />
            <TextField
              label="New password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_RULES.min}
              maxLength={PASSWORD_RULES.max}
              hint={PASSWORD_HINT}
              autoFocus
            />
            <TextField
              label="Confirm the new password"
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
            />
            <Button type="submit" size="lg" fullWidth>
              Set password
            </Button>
          </form>
        ) : (
          <a href="/forgot-password" className={buttonClasses('secondary', 'lg', 'w-full')}>
            Request a new link
          </a>
        )}
      </Frame>
    );
  }

  async function Invite({ searchParams }: PageProps) {
    if (portalEnv().PORTAL_DATA === 'demo') return <DemoUnavailable title="Invitation" />;
    const q = await searchParams;
    const token = one(q.token) ?? '';
    const h = await headers();
    const preview = token
      ? await apiAs(portalEnv(), undefined, clientIpFrom(h.get('x-forwarded-for'), h.get('x-real-ip')))
          .invitations.lookup(token)
          .catch((error: unknown) =>
            error instanceof PrudentApiError && error.status < 500 ? null : undefined,
          )
      : null;
    return (
      <Frame>
        {preview ? (
          <>
            <AuthHeading
              title={`Join ${preview.organization.name}`}
              description={`You have been invited as ${withArticle(roleLabel(preview.role))}. Choose a password to finish setting up your account.`}
            />
            <Messages error={one(q.error)} />
            <form method="post" action="/auth/accept-invite" className="flex flex-col gap-4">
              <input type="hidden" name="token" value={token} />
              <TextField
                label="Email"
                name="email-display"
                type="email"
                value={preview.email}
                readOnly
                disabled
              />
              <TextField
                label="Password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={PASSWORD_RULES.min}
                maxLength={PASSWORD_RULES.max}
                hint={PASSWORD_HINT}
                autoFocus
              />
              <TextField
                label="Confirm the password"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
              />
              <Button type="submit" size="lg" fullWidth>
                Create account and sign in
              </Button>
            </form>
          </>
        ) : (
          <>
            <AuthHeading title="Invitation" />
            <Messages error={preview === undefined ? 'unavailable' : 'link_unavailable'} />
            <a href="/sign-in" className={LINK}>
              Go to sign in
            </a>
          </>
        )}
      </Frame>
    );
  }

  return { SignIn, ForgotPassword, ResetPassword, Invite };
}
