import 'server-only';
import { PrudentApiError } from '@ark-prudent/api-client';
import { type PrudentApi, apiAs } from './api.js';
import type { Me } from '@ark-prudent/contracts';
import { cookies, headers } from 'next/headers.js';
import { redirect } from 'next/navigation.js';
import { cache } from 'react';
import { type PortalEnv, portalEnv } from './env.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import { clientIpFrom, safeReturnTo } from '../auth/request-checks.js';
import { type SessionPayload, unsealSession } from '../auth/session-seal.js';
import type { PortalData, Viewer } from '../data/types.js';
import { demoData } from '../data/demo/book.js';
import { demoOrganization, demoViewer } from '../data/demo/store.js';

import { PATHNAME_HEADER, SESSION_COOKIE } from '../lib/constants.js';

export { PATHNAME_HEADER, SESSION_COOKIE, apiAs, type PrudentApi };

export async function readSession(env: PortalEnv = portalEnv()): Promise<SessionPayload | undefined> {
  return unsealSession((await cookies()).get(SESSION_COOKIE)?.value, env.PORTAL_SESSION_SECRET);
}

/**
 * The signed-in member: who they are (`me`), and the `data` their pages read and act through. In
 * `demo` mode `data` is the sample book seen as this person; in `api` mode it will be the API.
 */
export type Member = { me: Me; viewer: Viewer; data: PortalData; env: PortalEnv };

/** A demo session's token names a sample person: `demo:<key>`. Never accepted in `api` mode. */
export const DEMO_TOKEN_PREFIX = 'demo:';

function demoMember(env: PortalEnv, portal: PortalId, token: string): Outcome {
  const viewer = demoViewer(token.slice(DEMO_TOKEN_PREFIX.length));
  if (!viewer) return { go: '/auth/expired' };
  if (viewer.type !== PORTALS[portal].admits) return { go: '/auth/wrong-portal' };
  const org = demoOrganization(viewer.organizationId)!;
  const me: Me = {
    user: { id: viewer.userId, displayName: viewer.name },
    organization: {
      id: org.id,
      type: org.type,
      name: org.name,
      status: org.status,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    role: viewer.role,
  };
  return { member: { me, viewer, data: demoData(viewer), env } };
}

function apiData(): PortalData {
  throw new Error(
    'PORTAL_DATA=api: the API data source is wired in the integration session; run with PORTAL_DATA=demo.',
  );
}

type Outcome = { member: Member } | { go: string };

/**
 * The signed-in member of THIS portal, or a redirect: no session → sign-in; an expired or revoked
 * one → clear it and sign in again; a suspended membership → the suspended page; another portal's
 * organisation type → signed out with "wrong portal" (ADR-018 §2). Cached per request, so a layout
 * and its page share one `GET /v1/me`.
 */
export const requireMember = cache(async (portal: PortalId): Promise<Member> => {
  const outcome = await resolveMember(portal);
  if ('go' in outcome) redirect(outcome.go);
  return outcome.member;
});

async function resolveMember(portal: PortalId): Promise<Outcome> {
  const env = portalEnv();
  const h = await headers();
  const returnTo = safeReturnTo(h.get(PATHNAME_HEADER));
  const query = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const session = await readSession(env);
  if (!session) return { go: `/sign-in${query}` };
  if (env.PORTAL_DATA === 'demo') {
    if (!session.token.startsWith(DEMO_TOKEN_PREFIX)) return { go: `/auth/expired${query}` };
    return demoMember(env, portal, session.token);
  }
  if (session.token.startsWith(DEMO_TOKEN_PREFIX)) return { go: `/auth/expired${query}` };

  const api = apiAs(env, session.token, clientIpFrom(h.get('x-forwarded-for'), h.get('x-real-ip')));
  try {
    const me = await api.me();
    if (me.organization.type !== PORTALS[portal].admits) return { go: '/auth/wrong-portal' };
    const viewer: Viewer = {
      userId: me.user.id,
      name: me.user.displayName,
      organizationId: me.organization.id,
      type: me.organization.type,
      role: me.role,
    };
    return { member: { me, viewer, data: apiData(), env } };
  } catch (error) {
    if (error instanceof PrudentApiError && error.status === 401) return { go: `/auth/expired${query}` };
    if (error instanceof PrudentApiError && error.status === 403 && error.code === 'membership_inactive')
      return { go: '/auth/suspended' };
    throw error;
  }
}
