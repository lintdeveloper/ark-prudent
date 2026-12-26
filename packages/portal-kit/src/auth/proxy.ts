import { PATHNAME_HEADER, SESSION_COOKIE } from '../lib/constants.js';

export { PATHNAME_HEADER, SESSION_COOKIE };

/** Pages anyone may reach. Everything else needs a session cookie (whose validity the API decides). */
const PUBLIC = [
  /^\/sign-in$/,
  /^\/forgot-password$/,
  /^\/reset$/,
  /^\/invite$/,
  /^\/auth\//,
  /^\/api\/health$/,
];

export type ProxyDecision = {
  /** Where to send a request that has no session cookie at all; undefined to let it through. */
  redirectTo?: string;
  /** Pages whose URL carries a one-time link token must never leak it in a Referer header. */
  noReferrer: boolean;
};

/**
 * What each portal's request proxy (Next.js `proxy.ts`) does before any page renders. Two cheap
 * things only: a request with no session cookie goes straight to sign-in (remembering where it was
 * going), and link-token pages get `Referrer-Policy: no-referrer`. It never decides who may see
 * what; the API and requireMember do. Pure, so it is tested without Next.
 */
export function proxyDecision(pathname: string, search: string, hasSessionCookie: boolean): ProxyDecision {
  const noReferrer = pathname === '/reset' || pathname === '/invite';
  if (hasSessionCookie || PUBLIC.some((p) => p.test(pathname))) return { noReferrer };
  const target = `${pathname}${search}`;
  return {
    noReferrer,
    redirectTo: pathname === '/' ? '/sign-in' : `/sign-in?returnTo=${encodeURIComponent(target)}`,
  };
}
