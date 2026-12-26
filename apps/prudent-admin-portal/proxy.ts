import { PATHNAME_HEADER, proxyDecision, sessionCookie } from '@ark-prudent/portal-kit/proxy';
import { PORTAL } from './lib/portal';
import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const decision = proxyDecision(pathname, search, request.cookies.has(sessionCookie(PORTAL)));
  const headers = new Headers(request.headers);
  headers.set(PATHNAME_HEADER, `${pathname}${search}`);
  const response = decision.redirectTo
    ? NextResponse.redirect(new URL(decision.redirectTo, request.nextUrl), 307)
    : NextResponse.next({ request: { headers } });
  if (decision.noReferrer) response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
