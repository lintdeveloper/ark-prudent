import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvValidationError, parseEnv } from './env';
import { AppEnvironmentSchema, isDeveloperEnvironment } from './environment';
import { IdempotencyKeySchema, booleanFlagField, postgresUrlField } from './fields';

const schema = z.object({ APP_ENV: AppEnvironmentSchema, DATABASE_URL: postgresUrlField });

describe('parseEnv', () => {
  it('returns typed config when valid', () => {
    expect(parseEnv(schema, { APP_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost:5434/db' })).toEqual(
      {
        APP_ENV: 'test',
        DATABASE_URL: 'postgresql://u:p@localhost:5434/db',
      },
    );
  });

  it('refuses an unset APP_ENV instead of defaulting it', () => {
    expect(() => parseEnv(schema, { DATABASE_URL: 'postgresql://u:p@h/db' })).toThrow(/APP_ENV: is required/);
  });

  it('never echoes a rejected value, which may be a secret', () => {
    const secret = 'mysql://admin:S3cr3t-P4ss@db/x';
    try {
      parseEnv(schema, { APP_ENV: 'prod-ish', DATABASE_URL: secret });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      const message = (e as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('APP_ENV: must be one of: development, test, staging, production');
      expect(message).not.toContain('S3cr3t');
      expect(message).not.toContain('prod-ish');
    }
  });
});

describe('isDeveloperEnvironment', () => {
  it('is an allowlist: staging is not a developer environment', () => {
    expect(isDeveloperEnvironment('development')).toBe(true);
    expect(isDeveloperEnvironment('test')).toBe(true);
    expect(isDeveloperEnvironment('staging')).toBe(false);
    expect(isDeveloperEnvironment('production')).toBe(false);
  });
});

describe('fields', () => {
  it('accepts only literal true/false flags', () => {
    expect(booleanFlagField.parse('true')).toBe(true);
    expect(booleanFlagField.safeParse('1').success).toBe(false);
  });

  it('bounds idempotency keys', () => {
    expect(IdempotencyKeySchema.safeParse('invoice-2026-0001').success).toBe(true);
    expect(IdempotencyKeySchema.safeParse('short').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('x'.repeat(129)).success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('has space in it').success).toBe(false);
  });
});
