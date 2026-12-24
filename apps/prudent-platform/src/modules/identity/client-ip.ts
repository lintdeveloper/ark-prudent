import { timingSafeEqual } from 'node:crypto';

export const PORTAL_KEY_HEADER = 'x-portal-key';

type IpRequest = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};

/**
 * The end user's IP, for rate limiting (ADR-013 §9). Portal SERVERS call the API on the user's
 * behalf, so every request would otherwise share the portal server's address. A portal proves it is
 * one of ours with `x-portal-key`; only then is its `x-forwarded-for` believed. Anyone else is
 * limited by their own connection address, whatever headers they send.
 */
export function clientIp(req: IpRequest, portalKeys: readonly string[]): string {
  const direct = req.socket?.remoteAddress ?? 'unknown';
  const key = header(req, 'x-portal-key');
  if (!key || !portalKeys.some((k) => constantTimeEquals(k, key))) return rateLimitAddress(direct);
  const forwarded = header(req, 'x-forwarded-for')?.split(',')[0]?.trim();
  return rateLimitAddress(forwarded && /^[0-9a-fA-F:.]{2,45}$/.test(forwarded) ? forwarded : direct);
}

/**
 * The address a limit is counted against. One IPv6 subscriber is normally given a whole /64, so
 * counting each address separately would let them take a fresh one per request: an IPv6 address
 * counts as its /64. IPv4, and IPv4 mapped into IPv6, count as the single address.
 */
export function rateLimitAddress(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

function header(req: IpRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function constantTimeEquals(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
