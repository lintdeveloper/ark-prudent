import { PATHNAME_HEADER, sessionCookie } from '../lib/constants.js';

export { PATHNAME_HEADER, sessionCookie };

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

/** A fresh nonce for one response: 128 random bits, base64. Never reused, never derived from input. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The Content-Security-Policy every portal page is served with. The policy that matters is
 * `script-src`: only scripts carrying this response's nonce run, and what they load inherits the
 * trust ('strict-dynamic'), so an injected `<script>` or inline handler does not execute even where
 * output encoding failed. Next.js reads the nonce back from the request header and stamps it on its
 * own scripts, which is why every page renders dynamically.
 *
 * Styles allow 'unsafe-inline': a nonce cannot cover a `style` ATTRIBUTE, which React renders
 * (the progress bars), and an injected style cannot run code. Nothing is fetched or framed from
 * another origin, so everything else is 'self' or 'none'. Development adds what `next dev` needs
 * (eval for React's error overlay) and drops the HTTPS upgrade, which would break http://127.0.0.1.
 */
export function contentSecurityPolicy(nonce: string, options: { development: boolean }): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(options.development ? [] : ['upgrade-insecure-requests']),
  ];
  return directives.join('; ');
}

/**
 * Routes that set their own, stricter policy, which the page policy must not replace. Evidence
 * downloads and the audit trail export are served `sandbox; default-src 'none'`: a file never runs
 * as the portal's origin. The proxy's response header would otherwise overwrite it.
 */
const OWN_POLICY = [/^\/reports\/[^/]+\/evidence\/[^/]+$/, /^\/audit\/export$/];

export function servesItsOwnPolicy(pathname: string): boolean {
  return OWN_POLICY.some((p) => p.test(pathname));
}
