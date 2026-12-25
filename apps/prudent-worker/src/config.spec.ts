import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config';

const base = { DATABASE_URL: 'postgresql://w:p@localhost:5434/x' };
const deployed = {
  DATABASE_URL: 'postgresql://prudent_worker:p@db.internal:5432/ark?sslmode=verify-full',
  SMTP_URL: 'smtps://u:p@smtp.example.com:465',
};

describe('loadWorkerConfig', () => {
  it('sends mail to Mailpit on loopback by default in development', () => {
    expect(loadWorkerConfig({ ...base, APP_ENV: 'development' }).SMTP_URL).toBe('smtp://127.0.0.1:1025');
  });

  it('refuses to start in staging or production without an SMTP server', () => {
    for (const APP_ENV of ['staging', 'production'])
      expect(() => loadWorkerConfig({ DATABASE_URL: deployed.DATABASE_URL, APP_ENV })).toThrow(/SMTP_URL/);
    expect(loadWorkerConfig({ ...deployed, APP_ENV: 'production' }).SMTP_URL).toBe(deployed.SMTP_URL);
  });

  it('refuses unencrypted mail and an unverified database connection when deployed (S1/session-21)', () => {
    for (const APP_ENV of ['staging', 'production']) {
      expect(() =>
        loadWorkerConfig({ ...deployed, APP_ENV, SMTP_URL: 'smtp://u:p@smtp.example.com:587' }),
      ).toThrow(/SMTP_URL: must be smtps/);
      expect(
        loadWorkerConfig({
          ...deployed,
          APP_ENV,
          SMTP_URL: 'smtp://u:p@smtp.example.com:587?requireTLS=true',
        }).SMTP_URL,
      ).toContain('requireTLS=true');
      expect(() =>
        loadWorkerConfig({
          ...deployed,
          APP_ENV,
          SMTP_URL: `${deployed.SMTP_URL}?tls.rejectUnauthorized=false`,
        }),
      ).toThrow(/SMTP_URL: must not weaken TLS/);
      expect(() => loadWorkerConfig({ ...deployed, APP_ENV, DATABASE_URL: base.DATABASE_URL })).toThrow(
        /DATABASE_URL: must set sslmode=verify-full/,
      );
    }
  });

  it('keeps development on plain loopback mail and database', () => {
    expect(
      loadWorkerConfig({ ...base, APP_ENV: 'development', SMTP_URL: 'smtp://127.0.0.1:1025' }),
    ).toMatchObject({
      SMTP_URL: 'smtp://127.0.0.1:1025',
      RATE_LIMIT_SWEEP_INTERVAL_MS: 600_000,
      RATE_LIMIT_SWEEP_BATCH: 1_000,
    });
  });

  it('never echoes the SMTP password from a refused URL', () => {
    try {
      loadWorkerConfig({
        ...deployed,
        APP_ENV: 'production',
        SMTP_URL: 'smtp://u:Sup3r-S3cret@smtp.example.com',
      });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain('SMTP_URL');
      expect((e as Error).message).not.toContain('Sup3r-S3cret');
    }
  });
});
