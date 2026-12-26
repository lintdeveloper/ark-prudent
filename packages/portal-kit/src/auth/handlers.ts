import 'server-only';
import { PrudentApiError } from '@ark-prudent/api-client';
import { PASSWORD_RULES, type Session } from '@ark-prudent/contracts';
import { NextResponse, type NextRequest } from 'next/server.js';
import { type PortalEnv, isDeployed, portalEnv } from '../server/env.js';
import { PORTALS, type PortalId } from '../lib/portals.js';
import { clientIpFrom, safeReturnTo, sameOrigin } from './request-checks.js';
import { apiAs } from '../server/api.js';
import { sessionCookie } from '../lib/constants.js';
import { SUSPENDED, WRONG_PORTAL, checkMember, type Outcome } from '../server/session-check.js';
import { sealSession, unsealSession } from './session-seal.js';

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
  portal: PortalId,
  session: Pick<Session, 'token' | 'expiresAt'>,
): NextResponse {
  res.cookies.set(
    sessionCookie(portal),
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

function clearSession(res: NextResponse, env: PortalEnv, portal: PortalId): NextResponse {
  res.cookies.set(sessionCookie(portal), '', {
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
  return setSession(seeOther(returnTo), env, portal, session);
}

export function signInHandler(portal: PortalId) {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    const field = await formOf(req);
    const returnTo = safeReturnTo(field('returnTo'));
    const back = (error: string) =>
      seeOther(withQuery('/sign-in', { error, returnTo: returnTo === '/' ? undefined : returnTo }));
    if (!fromHere) return back('origin');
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

export function signOutHandler(portal: PortalId) {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { env, ip, fromHere } = requestContext(req);
    if (!fromHere) return seeOther('/');
    const session = unsealSession(req.cookies.get(sessionCookie(portal))?.value, env.PORTAL_SESSION_SECRET);
    if (session)
      await apiAs(env, session.token, ip)
        .auth.signOut()
        .catch(() => undefined);
    return clearSession(seeOther(withQuery('/sign-in', { notice: 'signed_out' })), env, portal);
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

/**
 * The three pages below are GETs, so ANY link, from any site, reaches them with the member's cookie
 * (SameSite=Lax sends it on a top-level navigation), and the Origin check that guards the form posts
 * cannot apply. Each therefore re-checks the session the way a page load does and acts only when
 * the condition it names is true: a valid member sent here by someone else's link just goes home,
 * signed in.
 */
async function sessionOutcome(req: NextRequest, portal: PortalId, returnTo = '/') {
  const env = portalEnv();
  const ip = clientIpFrom(req.headers.get('x-forwarded-for'), req.headers.get('x-real-ip'));
  const session = unsealSession(req.cookies.get(sessionCookie(portal))?.value, env.PORTAL_SESSION_SECRET);
  // The API unreachable is not proof of anything: leave the session alone and say so.
  const outcome: Outcome | undefined = await checkMember(env, portal, session, ip, returnTo).catch(
    () => undefined,
  );
  return { env, ip, session, outcome };
}

const isMember = (o: Outcome | undefined): boolean => o !== undefined && 'member' in o;
const goesTo = (o: Outcome | undefined, path: string): boolean =>
  o !== undefined && 'go' in o && (o.go === path || o.go.startsWith(`${path}?`));

/** A session the API no longer honours: drop the cookie and sign in again, coming back afterwards. */
export function sessionExpiredHandler(portal: PortalId) {
  return async function GET(req: NextRequest): Promise<NextResponse> {
    const returnTo = safeReturnTo(req.nextUrl.searchParams.get('returnTo'));
    const { env, outcome } = await sessionOutcome(req, portal, returnTo);
    if (outcome === undefined) return seeOther(withQuery('/sign-in', { error: 'unavailable' }));
    if (isMember(outcome)) return seeOther(returnTo);
    if (goesTo(outcome, WRONG_PORTAL) || goesTo(outcome, SUSPENDED))
      return seeOther((outcome as { go: string }).go);
    return clearSession(
      seeOther(
        withQuery('/sign-in', {
          error: 'session_expired',
          returnTo: returnTo === '/' ? undefined : returnTo,
        }),
      ),
      env,
      portal,
    );
  };
}

/** A member of another organisation type reached this portal: revoke that session here and say so. */
export function wrongPortalHandler(portal: PortalId) {
  return async function GET(req: NextRequest): Promise<NextResponse> {
    const { env, ip, session, outcome } = await sessionOutcome(req, portal);
    if (outcome === undefined) return seeOther(withQuery('/sign-in', { error: 'unavailable' }));
    if (!goesTo(outcome, WRONG_PORTAL))
      return seeOther(isMember(outcome) ? '/' : (outcome as { go: string }).go);
    if (session)
      await apiAs(env, session.token, ip)
        .auth.signOut()
        .catch(() => undefined);
    return clearSession(seeOther(withQuery('/sign-in', { error: 'wrong_portal' })), env, portal);
  };
}

/** A suspended or ended membership: the session is useless here, so clear it and explain. */
export function suspendedHandler(portal: PortalId) {
  return async function GET(req: NextRequest): Promise<NextResponse> {
    const { env, outcome } = await sessionOutcome(req, portal);
    if (outcome === undefined) return seeOther(withQuery('/sign-in', { error: 'unavailable' }));
    if (!goesTo(outcome, SUSPENDED))
      return seeOther(isMember(outcome) ? '/' : (outcome as { go: string }).go);
    return clearSession(seeOther(withQuery('/sign-in', { error: 'membership_inactive' })), env, portal);
  };
}

/**
 * One evidence file, as the signed-in person: the portal asks the API with THEIR session, so the
 * API decides whether they may see it (an investor only a published report's). Served as a download
 * under a sandbox policy: the bytes were sniffed on upload, but a portal never renders a stored file
 * inline on its own origin.
 */
export function evidenceDownloadHandler(portal: PortalId) {
  return async function GET(
    req: NextRequest,
    ctx: { params: Promise<{ id: string; evidenceId: string }> },
  ): Promise<NextResponse> {
    const { id, evidenceId } = await ctx.params;
    // Resolved as the pages resolve it, but answered as a route: a page's redirect() helper is not
    // available here, so an unusable session is a 303 to where the page would have sent it.
    const { outcome } = await sessionOutcome(req, portal, safeReturnTo(req.nextUrl.pathname));
    if (outcome === undefined)
      return new NextResponse('The service is unavailable.', {
        status: 503,
        headers: { 'cache-control': 'no-store' },
      });
    if ('go' in outcome) return seeOther(outcome.go);
    const file = await outcome.member.data.evidenceContent(id, evidenceId);
    if (!file)
      return new NextResponse('Not found.', { status: 404, headers: { 'cache-control': 'no-store' } });
    return new NextResponse(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), {
      status: 200,
      headers: {
        'content-type': file.contentType,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName ?? 'evidence')}`,
        'content-length': String(file.bytes.byteLength),
        'cache-control': 'private, no-store',
        'content-security-policy': "sandbox; default-src 'none'",
        'x-content-type-options': 'nosniff',
      },
    });
  };
}

/**
 * The audit export (ADR-042), as the signed-in administrator. A form POST, not a link: the export is
 * recorded in the audit trail, so it must come from a page on this portal (the same-origin check
 * every form post here makes), never from a link on another site. The API decides who may export.
 */
export function auditExportHandler(portal: PortalId) {
  return async function POST(req: NextRequest): Promise<NextResponse> {
    const { fromHere } = requestContext(req);
    if (!fromHere)
      return new NextResponse('Refused: this request did not come from the portal.', {
        status: 403,
        headers: { 'cache-control': 'no-store' },
      });
    const { outcome } = await sessionOutcome(req, portal, '/audit');
    if (outcome === undefined)
      return new NextResponse('The service is unavailable.', {
        status: 503,
        headers: { 'cache-control': 'no-store' },
      });
    if ('go' in outcome) return seeOther(outcome.go);
    const file = await outcome.member.data.exportAudit();
    if (!file)
      return new NextResponse('Only a Prudent administrator can export the audit trail.', {
        status: 403,
        headers: { 'cache-control': 'no-store' },
      });
    return new NextResponse(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), {
      status: 200,
      headers: {
        'content-type': file.contentType,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName ?? 'audit-export.jsonl')}`,
        'content-length': String(file.bytes.byteLength),
        'cache-control': 'private, no-store',
        'content-security-policy': "sandbox; default-src 'none'",
        'x-content-type-options': 'nosniff',
      },
    });
  };
}
