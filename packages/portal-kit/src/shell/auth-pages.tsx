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

  async function SignIn({ searchParams }: PageProps) {
    const q = await searchParams;
    const returnTo = safeReturnTo(one(q.returnTo));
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
