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

  // The allowlist, not `!== 'production'`: staging is reachable too (AGENTS.md invariant).
  it('refuses demo data on staging as well: only development and test may run it', () =>
    expect(() =>
      portalEnv({
        ...base,
        APP_ENV: 'staging',
        PORTAL_DATA: 'demo',
        PORTAL_SESSION_SECRET: SECRET,
        PORTAL_KEY: SECRET,
      }),
    ).toThrow(/PORTAL_DATA/));

  it('serves the API by default outside development and test', () =>
    expect(
      portalEnv({ ...base, APP_ENV: 'staging', PORTAL_SESSION_SECRET: SECRET, PORTAL_KEY: SECRET })
        .PORTAL_DATA,
    ).toBe('api'));

  it('allows demo data in test', () =>
    expect(portalEnv({ ...base, APP_ENV: 'test' }).PORTAL_DATA).toBe('demo'));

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

  it.each([
    ['production', 'PORTAL_SESSION_SECRET'],
    ['production', 'PORTAL_KEY'],
    ['staging', 'PORTAL_SESSION_SECRET'],
    ['staging', 'PORTAL_KEY'],
  ] as const)('requires, in %s, %s', (appEnv, missing) => {
    const full: Record<string, string> = {
      ...base,
      APP_ENV: appEnv,
      PORTAL_DATA: 'api',
      PORTAL_SESSION_SECRET: SECRET,
      PORTAL_KEY: SECRET,
    };
    delete full[missing];
    expect(() => portalEnv(full)).toThrow(new RegExp(missing));
  });

  it('refuses a session secret shorter than 32 characters', () =>
    expect(() => portalEnv({ ...base, APP_ENV: 'development', PORTAL_SESSION_SECRET: 'short' })).toThrow(
      /PORTAL_SESSION_SECRET/,
    ));
});
