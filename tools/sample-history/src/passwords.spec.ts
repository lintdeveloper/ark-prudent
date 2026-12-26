import { SAMPLE_USERS } from '@ark-prudent/database';
import { describe, expect, it } from 'vitest';
import { historyPasswords } from './passwords';

/** A credentials file for every sample account, as `demo:credentials` writes it. */
function credentialsFile(skip: string[] = []): string {
  return SAMPLE_USERS.filter((u) => !skip.includes(u.key))
    .map((u, i) => {
      const password =
        u.key === 'prudent-analyst' ? 'AAAA-BBBB' : u.key === 'investor-a' ? 'CCCC-DDDD' : `PASS-${i}`;
      return `[${u.key}]\nemail    = ${u.mailbox}@x.ng\npassword = ${password}\n`;
    })
    .join('\n');
}
const FILE = credentialsFile();

describe('historyPasswords', () => {
  it('uses the shared SEED_PASSWORD in development and test, and requires it', () => {
    expect(historyPasswords({ env: 'development', deployedDemo: false, seedPassword: 'shared-pass-1' })).toBe(
      'shared-pass-1',
    );
    expect(() => historyPasswords({ env: 'test', deployedDemo: false })).toThrow('SEED_PASSWORD is not set');
  });

  it('refuses a deployed database without --deployed-demo, even with a shared password', () => {
    expect(() =>
      historyPasswords({
        env: 'production',
        deployedDemo: false,
        seedPassword: 'shared-pass-1',
        credentials: FILE,
      }),
    ).toThrow('without --deployed-demo');
  });

  it('on a deployed demo, signs each account in with its own password, never the shared one', () => {
    expect(() => historyPasswords({ env: 'production', deployedDemo: true, seedPassword: 'shared' })).toThrow(
      'needs --credentials',
    );
    const password = historyPasswords({
      env: 'staging',
      deployedDemo: true,
      seedPassword: 'shared',
      credentials: FILE,
    });
    if (typeof password === 'string') throw new Error('expected a password per account');
    expect(password('prudent-analyst')).toBe('AAAA-BBBB');
    expect(password('investor-a')).toBe('CCCC-DDDD');
  });

  it('refuses a credentials file missing an account before anything is written', () => {
    expect(() =>
      historyPasswords({
        env: 'production',
        deployedDemo: true,
        credentials: credentialsFile(['investor-b']),
      }),
    ).toThrow('the credentials file has no password for investor-b');
  });
});
