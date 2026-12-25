type Req = { url?: string };
type Res = { setHeader(name: string, value: string): unknown };

/**
 * Headers on EVERY response (S1/session-20). The API answers only JSON and file downloads, much of it
 * private, and sign-in and invitation accept return a session token in the body:
 *
 * - `Cache-Control: no-store`: no browser, proxy or CDN keeps a copy (OWASP session management).
 *   A route may narrow it further (evidence downloads send `private, no-store`).
 * - `X-Content-Type-Options: nosniff`: a response is never re-interpreted as another type.
 * - `X-Frame-Options: DENY` and `frame-ancestors 'none'`: nothing here is meant to be framed.
 * - `Referrer-Policy: no-referrer`: no URL here (an id, a cursor) is sent on to another site.
 *
 * The OpenAPI page (`/docs`, never enabled in production) is an HTML app, so it is spared the CSP.
 *
 * HSTS belongs to whatever terminates TLS in front of the API (ADR-019), not to the API itself.
 */
export function securityHeaders(req: Req, res: Res, next: () => void): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (!req.url?.startsWith('/docs'))
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
}
