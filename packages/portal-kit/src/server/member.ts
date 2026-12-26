import 'server-only';
import { type PrudentApi, apiAs } from './api.js';
import { cookies, headers } from 'next/headers.js';
import { redirect } from 'next/navigation.js';
import { cache } from 'react';
import { type PortalEnv, portalEnv } from './env.js';
import type { PortalId } from '../lib/portals.js';
import { clientIpFrom, safeReturnTo } from '../auth/request-checks.js';
import { type SessionPayload, unsealSession } from '../auth/session-seal.js';
import { type Member, type Outcome, checkMember } from './session-check.js';

import { PATHNAME_HEADER, sessionCookie } from '../lib/constants.js';

export { PATHNAME_HEADER, apiAs, type PrudentApi };
export type { Member } from './session-check.js';

export async function readSession(
  portal: PortalId,
  env: PortalEnv = portalEnv(),
): Promise<SessionPayload | undefined> {
  return unsealSession((await cookies()).get(sessionCookie(portal))?.value, env.PORTAL_SESSION_SECRET);
}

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
  return checkMember(
    env,
    portal,
    await readSession(portal, env),
    clientIpFrom(h.get('x-forwarded-for'), h.get('x-real-ip')),
    returnTo,
  );
}
