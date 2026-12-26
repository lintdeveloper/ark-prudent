/**
 * Where to go after signing in. Only a path on this portal is accepted: an absolute URL, a
 * protocol-relative `//host` or a backslash trick would make the sign-in page an open redirect.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  // Control characters (including tab and newline) are stripped by URL parsers, turning "/\t/evil" into "//evil".
  if ([...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) return '/';
  if (value.startsWith('/auth/')) return '/';
  return value;
}

/**
 * A form post must come from a page on this portal (ADR-018 §1), on top of SameSite=Lax. A missing
 * Origin is refused too: every browser that submits a form sends one.
 */
export function sameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The end user's address as the portal's own front proxy saw it: the LAST entry of
 * X-Forwarded-For, which that proxy appended. Earlier entries are whatever the client sent and are
 * not believed. The API trusts this only alongside the portal key (ADR-013 §9).
 */
export function clientIpFrom(forwardedFor: string | null, realIp: string | null): string | undefined {
  const last = forwardedFor
    ?.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  const candidate = last ?? realIp?.trim();
  if (!candidate || candidate.length > 64 || !/^[0-9a-fA-F:.]+$/.test(candidate)) return undefined;
  return candidate;
}
