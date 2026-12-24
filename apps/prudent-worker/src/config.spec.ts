import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config';

const base = { DATABASE_URL: 'postgresql://w:p@localhost:5434/x' };

describe('loadWorkerConfig', () => {
  it('sends mail to Mailpit on loopback by default in development', () => {
    expect(loadWorkerConfig({ ...base, APP_ENV: 'development' }).SMTP_URL).toBe('smtp://127.0.0.1:1025');
  });

  it('refuses to start in staging or production without an SMTP server', () => {
    for (const APP_ENV of ['staging', 'production'])
      expect(() => loadWorkerConfig({ ...base, APP_ENV })).toThrow(/SMTP_URL/);
    expect(
      loadWorkerConfig({ ...base, APP_ENV: 'production', SMTP_URL: 'smtps://u:p@smtp.example.com:465' })
        .SMTP_URL,
    ).toBe('smtps://u:p@smtp.example.com:465');
  });
});
