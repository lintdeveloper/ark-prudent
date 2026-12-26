import { describe, expect, it } from 'vitest';
import { assertConnectionSecurity, connectionSecurityIssue } from './connection-security';

const answering = (row: { ssl: boolean | null; version: string | null } | undefined) => async () =>
  row ? [row] : [];
const unreachable = async (): Promise<unknown[]> => {
  throw new Error('connect ECONNREFUSED 10.0.0.5:5432 postgresql://app:secret@db');
};

describe('assertConnectionSecurity', () => {
  it.each(['staging', 'production'])('refuses an unencrypted or old-TLS connection in %s', async (env) => {
    await expect(
      assertConnectionSecurity(answering({ ssl: false, version: null }), env, 'api'),
    ).rejects.toThrow(/api: the database connection is not encrypted/);
    await expect(
      assertConnectionSecurity(answering({ ssl: true, version: 'TLSv1.1' }), env, 'api'),
    ).rejects.toThrow(/version=TLSv1.1/);
    await expect(assertConnectionSecurity(answering(undefined), env, 'api')).rejects.toThrow(/ssl=false/);
  });

  it('accepts TLS 1.2 and 1.3 when deployed', async () => {
    for (const version of ['TLSv1.2', 'TLSv1.3'])
      expect(await assertConnectionSecurity(answering({ ssl: true, version }), 'production', 'api')).toEqual({
        outcome: 'verified',
        found: { ssl: true, version },
      });
  });

  it('deployed but unreachable: unverified, not a crash, and the error text (which may hold a URL) is not kept', async () => {
    const result = await assertConnectionSecurity(unreachable, 'production', 'api');
    expect(result).toEqual({ outcome: 'unverified', reason: 'Error' });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('queries nothing in development and test', async () => {
    for (const env of ['development', 'test'])
      expect(await assertConnectionSecurity(unreachable, env, 'api')).toEqual({ outcome: 'not_required' });
  });
});

describe('connectionSecurityIssue (the readiness rule)', () => {
  it('passes only TLS 1.2 and 1.3', () => {
    expect(connectionSecurityIssue({ ssl: true, version: 'TLSv1.3' })).toBeNull();
    expect(connectionSecurityIssue({ ssl: true, version: 'TLSv1.2' })).toBeNull();
    expect(connectionSecurityIssue({ ssl: true, version: 'TLSv1' })).toMatch(/not encrypted/);
    expect(connectionSecurityIssue({ ssl: false, version: null })).toMatch(/ssl=false/);
  });
});
