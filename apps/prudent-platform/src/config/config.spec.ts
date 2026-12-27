import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { developmentAuditSealKey } from '@ark-prudent/database';
import { loadPlatformConfig } from './config';

const SECRET = 'a'.repeat(48);
const KEY = 'k'.repeat(40);
/** Shaped like `openssl rand -base64 48`: what a deployed environment must look like. */
// Generated per run, never written down: a literal shaped like a secret reads as one to a scanner.
const RANDOM_SECRET = randomBytes(36).toString('base64');
const RANDOM_KEY = randomBytes(24).toString('base64url');
const SEAL_PUBLIC_KEY = (
  generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }) as Buffer
).toString('base64');
const base = {
  APP_ENV: 'development',
  PORT: '3100',
  DATABASE_URL: 'postgresql://a:b@localhost:5434/x',
  AUTH_DATABASE_URL: 'postgresql://auth:b@localhost:5434/x',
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
  DATABASE_URL: 'postgresql://prudent_app:pw@db.internal:5432/ark?sslmode=verify-full',
  AUTH_DATABASE_URL: 'postgresql://prudent_auth:pw@db.internal:5432/ark?sslmode=verify-full',
  EVIDENCE_STORAGE: 's3',
  S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  S3_BUCKET: 'prudent-evidence',
  S3_ACCESS_KEY_ID: 'id',
  S3_SECRET_ACCESS_KEY: 'secret',
  CORS_ORIGINS: 'https://admin.example.com',
  AUDIT_SEAL_PUBLIC_KEYS: SEAL_PUBLIC_KEY,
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

  it('refuses to deploy without a seal public key to check the audit trail with, or with a bad one (ADR-039)', () => {
    expect(() => loadPlatformConfig({ ...deployed, AUDIT_SEAL_PUBLIC_KEYS: '' })).toThrow(
      /AUDIT_SEAL_PUBLIC_KEYS: required in staging and production/,
    );
    expect(() => loadPlatformConfig({ ...deployed, AUDIT_SEAL_PUBLIC_KEYS: 'bm90LWEta2V5' })).toThrow(
      /AUDIT_SEAL_PUBLIC_KEYS: holds a key that is not/,
    );
    expect(() =>
      loadPlatformConfig({
        ...deployed,
        AUDIT_SEAL_PUBLIC_KEYS: `${SEAL_PUBLIC_KEY},${developmentAuditSealKey().publicKey}`,
      }),
    ).toThrow(/AUDIT_SEAL_PUBLIC_KEYS: includes the published development key/);
    // Development and test check seals with the development key, so local seals always verify.
    expect(loadPlatformConfig(base).AUDIT_SEAL_PUBLIC_KEYS).toBe(developmentAuditSealKey().publicKey);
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

  it('refuses an auth connection that signs in as the application role, in every environment (S1/session-21)', () => {
    for (const env of [base, deployed])
      expect(() => loadPlatformConfig({ ...env, AUTH_DATABASE_URL: env.DATABASE_URL })).toThrow(
        /AUTH_DATABASE_URL: must sign in as a different role/,
      );
    const { AUTH_DATABASE_URL: _, ...missing } = base;
    expect(() => loadPlatformConfig(missing)).toThrow(/AUTH_DATABASE_URL: is required/);
  });

  it('refuses insecure transport in staging and production, and only there (S1/session-21)', () => {
    const plain = 'postgresql://prudent_app:pw@db.internal:5432/ark';
    for (const APP_ENV of ['staging', 'production']) {
      const env = { ...deployed, APP_ENV };
      expect(() => loadPlatformConfig({ ...env, DATABASE_URL: plain })).toThrow(
        /DATABASE_URL: must set sslmode/,
      );
      expect(() =>
        loadPlatformConfig({ ...env, AUTH_DATABASE_URL: `${plain.replace('app', 'auth')}?sslmode=require` }),
      ).toThrow(/AUTH_DATABASE_URL: must set sslmode/);
      expect(() => loadPlatformConfig({ ...env, EVIDENCE_STORAGE: 'disk' })).toThrow(
        /EVIDENCE_STORAGE: must be s3/,
      );
      const { EVIDENCE_STORAGE: _, ...defaulted } = env;
      expect(() => loadPlatformConfig(defaulted)).toThrow(/EVIDENCE_STORAGE: must be s3/);
      expect(() =>
        loadPlatformConfig({ ...env, S3_ENDPOINT: 'http://acct.r2.cloudflarestorage.com' }),
      ).toThrow(/S3_ENDPOINT: must be https/);
      expect(() =>
        loadPlatformConfig({ ...env, CORS_ORIGINS: 'https://admin.example.com,http://investor.example.com' }),
      ).toThrow(/CORS_ORIGINS\.1: must be https/);
    }
    // Development keeps a plain local database, disk evidence and http origins.
    expect(
      loadPlatformConfig({ ...base, EVIDENCE_STORAGE: 'disk', CORS_ORIGINS: 'http://localhost:3101' }),
    ).toMatchObject({ EVIDENCE_STORAGE: 'disk', CORS_ORIGINS: ['http://localhost:3101'] });
  });

  it('names the refused key without echoing a password from a refused URL', () => {
    try {
      loadPlatformConfig({ ...deployed, DATABASE_URL: 'postgresql://prudent_app:Sup3r-S3cret@db/ark' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain('DATABASE_URL');
      expect((e as Error).message).not.toContain('Sup3r-S3cret');
    }
  });

  it('refuses OpenAPI in production', () => {
    expect(() => loadPlatformConfig({ ...deployed, OPENAPI_ENABLED: 'true' })).toThrow(/OPENAPI_ENABLED/);
  });

  it('leaves telemetry off by default, and wants an https collector when deployed (ARK-41)', () => {
    expect(loadPlatformConfig(base).OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
    expect(loadPlatformConfig(deployed).OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
    expect(
      loadPlatformConfig({ ...base, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' })
        .OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBe('http://127.0.0.1:4318');
    expect(() =>
      loadPlatformConfig({ ...deployed, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel.internal:4318' }),
    ).toThrow(/OTEL_EXPORTER_OTLP_ENDPOINT: must be https/);
    expect(
      loadPlatformConfig({ ...deployed, OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.internal:4318' })
        .OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBe('https://otel.internal:4318');
  });
});
