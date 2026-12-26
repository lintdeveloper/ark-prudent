import { describe, expect, it } from 'vitest';
import { portalEnv } from './env.js';

const SECRET = 's'.repeat(40);
const base = { PRUDENT_API_URL: 'http://127.0.0.1:3100' };

describe('portalEnv', () => {
  it('defaults development to the sample book and a local secret', () => {
    const env = portalEnv({ ...base, APP_ENV: 'development' });
    expect(env.PORTAL_DATA).toBe('demo');
    expect(env.PORTAL_SESSION_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it('refuses demo data in production: demo sign-in needs no password', () =>
    expect(() =>
      portalEnv({
        ...base,
        APP_ENV: 'production',
        PORTAL_DATA: 'demo',
        PORTAL_SESSION_SECRET: SECRET,
        PORTAL_KEY: SECRET,
      }),
    ).toThrow(/PORTAL_DATA/));

  it('allows demo data on staging, for a reviewer', () =>
    expect(
      portalEnv({
        ...base,
        APP_ENV: 'staging',
        PORTAL_DATA: 'demo',
        PORTAL_SESSION_SECRET: SECRET,
        PORTAL_KEY: SECRET,
      }).PORTAL_DATA,
    ).toBe('demo'));

  it('accepts a complete production configuration', () =>
    expect(
      portalEnv({
        ...base,
        APP_ENV: 'production',
        PORTAL_DATA: 'api',
        PORTAL_SESSION_SECRET: SECRET,
        PORTAL_KEY: SECRET,
      }).PORTAL_DATA,
    ).toBe('api'));

  it.each(['PORTAL_DATA', 'PORTAL_SESSION_SECRET', 'PORTAL_KEY'] as const)(
    'requires %s once deployed',
    (missing) => {
      const full: Record<string, string> = {
        ...base,
        APP_ENV: 'production',
        PORTAL_DATA: 'api',
        PORTAL_SESSION_SECRET: SECRET,
        PORTAL_KEY: SECRET,
      };
      delete full[missing];
      expect(() => portalEnv(full)).toThrow(new RegExp(missing));
    },
  );

  it('refuses a session secret shorter than 32 characters', () =>
    expect(() => portalEnv({ ...base, APP_ENV: 'development', PORTAL_SESSION_SECRET: 'short' })).toThrow(
      /PORTAL_SESSION_SECRET/,
    ));
});
