import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadPlatformConfig } from './config';

const SECRET = 'a'.repeat(48);
const KEY = 'k'.repeat(40);
/** Shaped like `openssl rand -base64 48`: what a deployed environment must look like. */
// Generated per run, never written down: a literal shaped like a secret reads as one to a scanner.
const RANDOM_SECRET = randomBytes(36).toString('base64');
const RANDOM_KEY = randomBytes(24).toString('base64url');
const base = {
  APP_ENV: 'development',
  PORT: '3100',
  DATABASE_URL: 'postgresql://a:b@localhost:5434/x',
  AUTH_SECRET: SECRET,
};
const deployed = {
  ...base,
  APP_ENV: 'production',
  AUTH_SECRET: RANDOM_SECRET,
  API_PUBLIC_URL: 'https://api.example.com',
  PORTAL_URL_ADMIN: 'https://admin.example.com',
  PORTAL_URL_INVESTOR: 'https://investor.example.com',
  PORTAL_URL_INVESTEE: 'https://investee.example.com',
  PORTAL_KEYS: `${RANDOM_KEY},${RANDOM_KEY}2`,
};

describe('loadPlatformConfig', () => {
  it('loads a minimal development config with safe defaults', () => {
    expect(loadPlatformConfig(base)).toMatchObject({
      PORT: 3100,
      OPENAPI_ENABLED: false,
      CORS_ORIGINS: [],
      SESSION_IDLE_MINUTES: 30,
      SESSION_ABSOLUTE_HOURS: 8,
      PORTAL_KEYS: [],
    });
  });

  it('keeps evidence on disk unless told otherwise, and needs every bucket setting for s3', () => {
    expect(loadPlatformConfig(base)).toMatchObject({ EVIDENCE_STORAGE: 'disk', S3_REGION: 'auto' });
    expect(() =>
      loadPlatformConfig({ ...base, EVIDENCE_STORAGE: 's3', S3_ENDPOINT: 'https://x.example' }),
    ).toThrow(/S3_BUCKET[\s\S]*S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/);
    expect(
      loadPlatformConfig({
        ...base,
        EVIDENCE_STORAGE: 's3',
        S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
        S3_BUCKET: 'prudent-evidence',
        S3_ACCESS_KEY_ID: 'id',
        S3_SECRET_ACCESS_KEY: 'secret',
      }),
    ).toMatchObject({ EVIDENCE_STORAGE: 's3', S3_FORCE_PATH_STYLE: false });
  });

  it('refuses to boot without a session secret, or with a short one', () => {
    const { AUTH_SECRET: _, ...noSecret } = base;
    expect(() => loadPlatformConfig(noSecret)).toThrow(/AUTH_SECRET/);
    expect(() => loadPlatformConfig({ ...base, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
  });

  it('accepts a complete production config', () => {
    expect(loadPlatformConfig(deployed).PORTAL_KEYS).toEqual([RANDOM_KEY, `${RANDOM_KEY}2`]);
  });

  it('refuses plain-http public URLs and missing portal keys in production', () => {
    expect(() =>
      loadPlatformConfig({ ...deployed, PORTAL_URL_INVESTOR: 'http://investor.example.com' }),
    ).toThrow(/PORTAL_URL_INVESTOR/);
    expect(() => loadPlatformConfig({ ...deployed, PORTAL_KEYS: '' })).toThrow(/PORTAL_KEYS/);
    expect(() => loadPlatformConfig({ ...deployed, PORTAL_KEYS: 'too-short' })).toThrow(/PORTAL_KEYS/);
  });

  it('refuses a placeholder or low-variety secret or portal key in staging and production (S1/session-20)', () => {
    // The published example is 58 characters, so a length rule alone let production boot with it.
    const example = 'replace-with-48-random-bytes-base64-at-least-32-characters';
    for (const APP_ENV of ['staging', 'production'])
      for (const AUTH_SECRET of [example, SECRET, 'change-me-change-me-change-me-change-me', 'ab'.repeat(24)])
        expect(() => loadPlatformConfig({ ...deployed, APP_ENV, AUTH_SECRET }), AUTH_SECRET).toThrow(
          /AUTH_SECRET/,
        );
    expect(() => loadPlatformConfig({ ...deployed, PORTAL_KEYS: KEY })).toThrow(/PORTAL_KEYS/);
    // Development and test keep their simple fixtures.
    expect(loadPlatformConfig({ ...base, AUTH_SECRET: example }).AUTH_SECRET).toBe(example);
  });

  it('refuses OpenAPI in production', () => {
    expect(() => loadPlatformConfig({ ...deployed, OPENAPI_ENABLED: 'true' })).toThrow(/OPENAPI_ENABLED/);
  });
});
