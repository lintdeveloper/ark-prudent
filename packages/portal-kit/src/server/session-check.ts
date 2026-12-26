import 'server-only';
import { PrudentApiError } from '@ark-prudent/api-client';
import type { Me } from '@ark-prudent/contracts';
import { apiAs } from './api.js';
import { apiData } from '../data/api/source.js';
import type { PortalEnv } from './env.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import type { SessionPayload } from '../auth/session-seal.js';
import type { PortalData, Viewer } from '../data/types.js';

/*
 * What a session is worth to a portal, with no Next.js request APIs, so both the pages (through
 * requireMember) and the route handlers can use it: a route bundle cannot import next/navigation.
 */

/**
 * The signed-in member: who they are (`me`), and the `data` their pages read and act through: the
 * API, as this person (ADR-018 §5).
 */
export type Member = { me: Me; viewer: Viewer; data: PortalData; env: PortalEnv };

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
    return { member: { me, viewer, data: apiData(api, viewer), env } };
  } catch (error) {
    if (error instanceof PrudentApiError && error.status === 401) return { go: `${EXPIRED}${query}` };
    if (error instanceof PrudentApiError && error.status === 403 && error.code === 'membership_inactive')
      return { go: SUSPENDED };
    throw error;
  }
}
