import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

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
