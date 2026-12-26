import 'server-only';
import { PrudentApiError } from '@ark-prudent/api-client';
import type { Me } from '@ark-prudent/contracts';
import { apiAs } from './api.js';
import type { PortalEnv } from './env.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import type { SessionPayload } from '../auth/session-seal.js';
import type { PortalData, Viewer } from '../data/types.js';
import { demoData } from '../data/demo/book.js';
import { demoOrganization, demoViewer } from '../data/demo/store.js';

/*
 * What a session is worth to a portal, with no Next.js request APIs, so both the pages (through
 * requireMember) and the route handlers can use it: a route bundle cannot import next/navigation.
 */

/**
 * The signed-in member: who they are (`me`), and the `data` their pages read and act through. In
 * `demo` mode `data` is the sample book seen as this person; in `api` mode it will be the API.
 */
export type Member = { me: Me; viewer: Viewer; data: PortalData; env: PortalEnv };

/** A demo session's token names a sample person: `demo:<key>`. Never accepted in `api` mode. */
export const DEMO_TOKEN_PREFIX = 'demo:';

function demoMember(env: PortalEnv, portal: PortalId, token: string): Outcome {
  const viewer = demoViewer(token.slice(DEMO_TOKEN_PREFIX.length));
  if (!viewer) return { go: EXPIRED };
  if (viewer.type !== PORTALS[portal].admits) return { go: WRONG_PORTAL };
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

/**
 * Not wired yet: the API data source arrives in the integration session. It fails on first USE, not
 * on construction, so a session can still be classified (who, which portal) in `api` mode.
 */
function apiData(): PortalData {
  return new Proxy({} as PortalData, {
    get() {
      throw new Error(
        'PORTAL_DATA=api: the API data source is wired in the integration session; run with PORTAL_DATA=demo.',
      );
    },
  });
}

export type Outcome = { member: Member } | { go: string };

/** Where an unusable session is sent. The GET handlers behind these act only when it is true. */
export const WRONG_PORTAL = '/auth/wrong-portal';
export const SUSPENDED = '/auth/suspended';
export const EXPIRED = '/auth/expired';

/**
 * What a session is worth to THIS portal: a member, or where to send them. Pages use it through
 * requireMember; the wrong-portal, expired and suspended handlers use it to check that what they are
 * about to do (clear a cookie, revoke a session) is actually warranted.
 */
export async function checkMember(
  env: PortalEnv,
  portal: PortalId,
  session: SessionPayload | undefined,
  ip: string | undefined,
  returnTo = '/',
): Promise<Outcome> {
  const query = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  if (!session) return { go: `/sign-in${query}` };
  if (env.PORTAL_DATA === 'demo') {
    if (!session.token.startsWith(DEMO_TOKEN_PREFIX)) return { go: `${EXPIRED}${query}` };
    return demoMember(env, portal, session.token);
  }
  if (session.token.startsWith(DEMO_TOKEN_PREFIX)) return { go: `${EXPIRED}${query}` };

  const api = apiAs(env, session.token, ip);
  try {
    const me = await api.me();
    if (me.organization.type !== PORTALS[portal].admits) return { go: WRONG_PORTAL };
    const viewer: Viewer = {
      userId: me.user.id,
      name: me.user.displayName,
      organizationId: me.organization.id,
      type: me.organization.type,
      role: me.role,
    };
    return { member: { me, viewer, data: apiData(), env } };
  } catch (error) {
    if (error instanceof PrudentApiError && error.status === 401) return { go: `${EXPIRED}${query}` };
    if (error instanceof PrudentApiError && error.status === 403 && error.code === 'membership_inactive')
      return { go: SUSPENDED };
    throw error;
  }
}
