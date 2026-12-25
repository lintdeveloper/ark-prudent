import { describe, expect, it } from 'vitest';
import { rateLimitSite } from '../../infrastructure/rate-limiter.service';
import { clientIp, rateLimitAddress } from './client-ip';

const KEY = 'p'.repeat(40);
const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '10.0.0.5' } });

describe('clientIp', () => {
  it('believes x-forwarded-for only from a caller holding a portal key', () => {
    expect(clientIp(req({ 'x-portal-key': KEY, 'x-forwarded-for': '102.89.34.10, 10.0.0.1' }), [KEY])).toBe(
      '102.89.34.10',
    );
  });

  it('ignores x-forwarded-for without a key, or with a wrong one, so a caller cannot pick its own bucket', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }), [KEY])).toBe('10.0.0.5');
    expect(clientIp(req({ 'x-portal-key': `${KEY}x`, 'x-forwarded-for': '1.2.3.4' }), [KEY])).toBe(
      '10.0.0.5',
    );
    expect(clientIp(req({ 'x-portal-key': KEY, 'x-forwarded-for': '1.2.3.4' }), [])).toBe('10.0.0.5');
  });

  it('falls back to the connection address when the forwarded value is not an IP', () => {
    expect(clientIp(req({ 'x-portal-key': KEY, 'x-forwarded-for': 'drop table' }), [KEY])).toBe('10.0.0.5');
  });
});

describe('rateLimitAddress', () => {
  it('counts an IPv6 address as its /64, however it is written, so one subscriber cannot rotate within it', () => {
    const a = rateLimitAddress('2001:db8:85a3:1:aaaa:bbbb:cccc:1');
    expect(a).toBe('2001:db8:85a3:1::/64');
    expect(rateLimitAddress('2001:0db8:85a3:0001:1111:2222:3333:4444')).toBe(a);
    expect(rateLimitAddress('2001:db8:85a3:1::9')).toBe(a);
    expect(rateLimitAddress('2001:db8:85a3:2::9')).not.toBe(a);
    expect(rateLimitAddress('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(rateLimitAddress('::1')).toBe('0:0:0:0::/64');
  });

  it('keeps IPv4 as the single address, including IPv4 mapped into IPv6', () => {
    expect(rateLimitAddress('102.89.34.10')).toBe('102.89.34.10');
    expect(rateLimitAddress('::ffff:102.89.34.10')).toBe('102.89.34.10');
  });

  it('applies to forwarded and direct addresses alike', () => {
    expect(clientIp({ headers: {}, socket: { remoteAddress: '2001:db8:1:2:3:4:5:6' } }, [KEY])).toBe(
      '2001:db8:1:2::/64',
    );
    expect(clientIp(req({ 'x-portal-key': KEY, 'x-forwarded-for': '2001:db8:1:2:3:4:5:6' }), [KEY])).toBe(
      '2001:db8:1:2::/64',
    );
  });
});

describe('rateLimitSite', () => {
  it('maps an IPv6 /64 bucket to its /48, and IPv4 to nothing', () => {
    expect(rateLimitSite('2001:db8:a:1::/64')).toBe('2001:db8:a::/48');
    expect(rateLimitSite(rateLimitAddress('2001:db8:a:ffff:1:2:3:4'))).toBe('2001:db8:a::/48');
    expect(rateLimitSite('203.0.113.7')).toBeNull();
  });
});
