import { describe, expect, it } from 'vitest';
import { historyPasswords } from './passwords';

const FILE =
  '[prudent-analyst]\nemail    = a@x.ng\npassword = AAAA-BBBB\n\n[investor-a]\npassword = CCCC-DDDD\n';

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
    expect(() => password('prudent-admin')).toThrow('no password for prudent-admin');
  });
});
