import 'server-only';
import { PrudentApiError } from '@ark-prudent/api-client';
import { PASSWORD_RULES, type Session } from '@ark-prudent/contracts';
import { NextResponse, type NextRequest } from 'next/server.js';
import { type PortalEnv, isDeployed, portalEnv } from '../server/env.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import { clientIpFrom, safeReturnTo, sameOrigin } from './request-checks.js';
import { apiAs } from '../server/api.js';
import { SESSION_COOKIE } from '../lib/constants.js';
import { sealSession, unsealSession } from './session-seal.js';
import { demoViewer } from '../data/demo/store.js';

const DEMO_TOKEN_PREFIX = 'demo:';
const isDemoToken = (token: string) => token.startsWith(DEMO_TOKEN_PREFIX);

/**
 * The form posts behind the sign-in, invitation and reset pages (ADR-018). Each answers with a 303
 * to a page, carrying at most an error CODE in the query (never the email or the password), so the
 * forms work without any client JavaScript and a refresh never re-submits.
 */

function seeOther(path: string): NextResponse {
  // A relative Location: behind a proxy the request's own URL can name an internal host.
  return new NextResponse(null, { status: 303, headers: { location: path } });
}

function withQuery(path: string, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

function setSession(
  res: NextResponse,
  env: PortalEnv,
  session: Pick<Session, 'token' | 'expiresAt'>,
): NextResponse {
  res.cookies.set(
    SESSION_COOKIE,
    sealSession({ token: session.token, expiresAt: session.expiresAt }, env.PORTAL_SESSION_SECRET),
    {
      httpOnly: true,
      secure: isDeployed(env),
      sameSite: 'lax',
      path: '/',
      expires: new Date(session.expiresAt),
    },
  );
  return res;
}

function clearSession(res: NextResponse, env: PortalEnv): NextResponse {
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: isDeployed(env),
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}

function requestContext(req: NextRequest) {
  const env = portalEnv();
  const ip = clientIpFrom(req.headers.get('x-forwarded-for'), req.headers.get('x-real-ip'));
  const fromHere = sameOrigin(
    req.headers.get('origin'),
    req.headers.get('x-forwarded-host') ?? req.headers.get('host'),
  );
  return { env, ip, fromHere };
}

async function formOf(req: NextRequest): Promise<(name: string) => string> {
  const form = await req.formData().catch(() => undefined);
  return (name) => {
    const value = form?.get(name);
    return typeof value === 'string' ? value : '';
  };
}

/** The API's answer, reduced to a code the page knows how to explain. */
function errorCode(error: unknown, fallback: string): string {
  if (!(error instanceof PrudentApiError)) return 'unavailable';
  if (error.status === 429) return 'rate_limited';
  if (error.status >= 500) return 'unavailable';
  return fallback;
}

function passwordProblem(password: string, confirm: string): string | undefined {
  if (password.length < PASSWORD_RULES.min) return 'password_too_short';
  if (password.length > PASSWORD_RULES.max) return 'password_too_long';
  if (password !== confirm) return 'password_mismatch';
  return undefined;
}

/**
 * Signs the person in only if their organisation is the type this portal serves. Another type's
 * session is revoked at the API straight away and never reaches a cookie (ADR-018 W2).
 */
async function admit(
  env: PortalEnv,
  ip: string | undefined,
  portal: PortalId,
  session: Session,
  returnTo: string,
) {
  const api = apiAs(env, session.token, ip);
  const me = await api.me().catch(() => undefined);
  if (!me || me.organization.type !== PORTALS[portal].admits) {
    await api.auth.signOut().catch(() => undefined);
    return seeOther(withQuery('/sign-in', { error: me ? 'wrong_portal' : 'unavailable' }));
  }
  return setSession(seeOther(returnTo), env, session);
}

export function signInHandler(portal: PortalId) {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    const field = await formOf(req);
    const returnTo = safeReturnTo(field('returnTo'));
    const back = (error: string) =>
      seeOther(withQuery('/sign-in', { error, returnTo: returnTo === '/' ? undefined : returnTo }));
    if (!fromHere) return back('origin');
    if (env.PORTAL_DATA === 'demo') {
      // Sample data: sign in as a sample person of THIS portal's type, no password (ADR-018 demo mode).
      const key = field('persona');
      const viewer = demoViewer(key);
      if (!viewer) return back('missing_fields');
      if (viewer.type !== PORTALS[portal].admits) return back('wrong_portal');
      const expiresAt = new Date(Date.now() + 12 * 3_600_000).toISOString();
      return setSession(seeOther(returnTo), env, { token: `${DEMO_TOKEN_PREFIX}${key}`, expiresAt });
    }
    const email = field('email').trim();
    const password = field('password');
    if (!email || !password) return back('missing_fields');
    let session: Session;
    try {
      session = await apiAs(env, undefined, ip).auth.signIn({ email, password });
    } catch (error) {
      return back(errorCode(error, 'invalid_credentials'));
    }
    return admit(env, ip, portal, session, returnTo);
  };
}

export function signOutHandler() {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    if (!fromHere) return seeOther('/');
    const session = unsealSession(req.cookies.get(SESSION_COOKIE)?.value, env.PORTAL_SESSION_SECRET);
    if (session && !isDemoToken(session.token))
      await apiAs(env, session.token, ip)
        .auth.signOut()
        .catch(() => undefined);
    return clearSession(seeOther(withQuery('/sign-in', { notice: 'signed_out' })), env);
  };
}

export function forgotPasswordHandler() {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    if (!fromHere) return seeOther(withQuery('/forgot-password', { error: 'origin' }));
    const email = (await formOf(req))('email').trim();
    if (!email) return seeOther(withQuery('/forgot-password', { error: 'missing_fields' }));
    try {
      await apiAs(env, undefined, ip).auth.requestPasswordReset({ email });
    } catch (error) {
      // A malformed address is the only thing worth saying; whether an account exists never is.
      return seeOther(withQuery('/forgot-password', { error: errorCode(error, 'invalid_email') }));
    }
    return seeOther(withQuery('/forgot-password', { notice: 'sent' }));
  };
}

export function resetPasswordHandler() {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    const field = await formOf(req);
    const token = field('token');
    const back = (error: string) => seeOther(withQuery('/reset', { token, error }));
    if (!fromHere) return back('origin');
    const password = field('password');
    const problem = passwordProblem(password, field('confirm'));
    if (problem) return back(problem);
    try {
      await apiAs(env, undefined, ip).auth.confirmPasswordReset({ token, password });
    } catch (error) {
      return back(errorCode(error, 'link_unavailable'));
    }
    return seeOther(withQuery('/sign-in', { notice: 'password_reset' }));
  };
}

export function acceptInvitationHandler(portal: PortalId) {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    const field = await formOf(req);
    const token = field('token');
    const back = (error: string) => seeOther(withQuery('/invite', { token, error }));
    if (!fromHere) return back('origin');
    const password = field('password');
    const problem = passwordProblem(password, field('confirm'));
    if (problem) return back(problem);
    let session: Session;
    try {
      session = await apiAs(env, undefined, ip).invitations.accept({ token, password });
    } catch (error) {
      return back(errorCode(error, 'link_unavailable'));
    }
    return admit(env, ip, portal, session, '/');
  };
}

/** A session the API no longer honours: drop the cookie and sign in again, coming back afterwards. */
export function sessionExpiredHandler() {
  return function GET(req: NextRequest): NextResponse {
    const env = portalEnv();
    const returnTo = safeReturnTo(req.nextUrl.searchParams.get('returnTo'));
    return clearSession(
      seeOther(
        withQuery('/sign-in', {
          error: 'session_expired',
          returnTo: returnTo === '/' ? undefined : returnTo,
        }),
      ),
      env,
    );
  };
}

/** A member of another organisation type reached this portal: revoke that session here and say so. */
export function wrongPortalHandler() {
  return async function GET(req: NextRequest): Promise<NextResponse> {
    const env = portalEnv();
    const session = unsealSession(req.cookies.get(SESSION_COOKIE)?.value, env.PORTAL_SESSION_SECRET);
    if (session && !isDemoToken(session.token)) {
      const ip = clientIpFrom(req.headers.get('x-forwarded-for'), req.headers.get('x-real-ip'));
      await apiAs(env, session.token, ip)
        .auth.signOut()
        .catch(() => undefined);
    }
    return clearSession(seeOther(withQuery('/sign-in', { error: 'wrong_portal' })), env);
  };
}

/** A suspended or ended membership: the session is useless here, so clear it and explain. */
export function suspendedHandler() {
  return function GET(): NextResponse {
    return clearSession(seeOther(withQuery('/sign-in', { error: 'membership_inactive' })), portalEnv());
  };
}
