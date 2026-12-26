import { describe, expect, it } from 'vitest';
import { portalEnv } from './env.js';

const SECRET = 's'.repeat(40);
const base = { PRUDENT_API_URL: 'http://127.0.0.1:3100' };

describe('portalEnv', () => {
  it('gives development a local session secret, so sign-in survives a restart', () => {
    const env = portalEnv({ ...base, APP_ENV: 'development' });
    expect(env.PORTAL_SESSION_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it('accepts a complete production configuration', () =>
    expect(
      portalEnv({ ...base, APP_ENV: 'production', PORTAL_SESSION_SECRET: SECRET, PORTAL_KEY: SECRET })
        .PORTAL_SESSION_SECRET,
    ).toBe(SECRET));

  it.each([
    ['production', 'PORTAL_SESSION_SECRET'],
    ['production', 'PORTAL_KEY'],
    ['staging', 'PORTAL_SESSION_SECRET'],
    ['staging', 'PORTAL_KEY'],
  ] as const)('requires, in %s, %s', (appEnv, missing) => {
    const full: Record<string, string> = {
      ...base,
      APP_ENV: appEnv,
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
