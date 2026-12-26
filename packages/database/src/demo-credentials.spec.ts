import { describe, expect, it } from 'vitest';
import { demoPassword, formatDemoCredentials, parseDemoCredentials, seedRefusal } from './demo-credentials';

describe('demoPassword', () => {
  it('is four groups of six from an alphabet without look-alikes', () => {
    for (let i = 0; i < 200; i++)
      expect(demoPassword()).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{6}(-[a-km-zA-HJ-NP-Z2-9]{6}){3}$/);
  });

  it('draws every character from the source it is given', () => {
    let n = 0;
    expect(demoPassword(() => n++ % 3)).toBe('abcabc-abcabc-abcabc-abcabc');
  });

  it('meets the API minimum of 12 characters and does not repeat', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => demoPassword()));
    expect(seen.size).toBe(1000);
    expect([...seen][0]!.length).toBe(27);
  });
});

describe('formatDemoCredentials', () => {
  it('writes one block per account with its portal URL when known', () => {
    const text = formatDemoCredentials(
      [
        {
          key: 'investor-a',
          name: 'Investor A User',
          email: 'a@x.ng',
          role: 'investor',
          portal: 'investor',
          password: 'p-1',
        },
        {
          key: 'alpha-user',
          name: 'Alpha',
          email: 'b@x.ng',
          role: 'investee',
          portal: 'investee',
          password: 'p-2',
        },
      ],
      { investor: 'https://investor.example' },
    );
    expect(text).toContain(
      '[investor-a]\nname     = Investor A User\nrole     = investor\nportal   = investor https://investor.example\nemail    = a@x.ng\npassword = p-1\n',
    );
    expect(text).toContain('portal   = investee\n');
    expect(text.startsWith('# Demo credentials. Never commit')).toBe(true);
  });
});

describe('parseDemoCredentials', () => {
  const creds = [
    {
      key: 'prudent-admin',
      name: 'Admin',
      email: 'a@x.ng',
      role: 'admin',
      portal: 'admin',
      password: 'AAAA-BBBB',
    },
    {
      key: 'investor-a',
      name: 'Investor A',
      email: 'b@x.ng',
      role: 'investor',
      portal: 'investor',
      password: 'CCCC-DDDD',
    },
  ] as const;

  it('reads back every password formatDemoCredentials wrote, by account key', () => {
    const text = formatDemoCredentials(creds, { admin: 'https://admin.example' });
    expect([...parseDemoCredentials(text)]).toEqual([
      ['prudent-admin', 'AAAA-BBBB'],
      ['investor-a', 'CCCC-DDDD'],
    ]);
  });

  it('refuses a file with no accounts, or an account without a password', () => {
    expect(() => parseDemoCredentials('# nothing here\n')).toThrow('lists no accounts');
    expect(() =>
      parseDemoCredentials('[prudent-admin]\nemail = a@x.ng\n[investor-a]\npassword = x\n'),
    ).toThrow('[prudent-admin] has no password');
    expect(() => parseDemoCredentials('[investor-a]\nemail = b@x.ng\n')).toThrow(
      '[investor-a] has no password',
    );
  });
});

describe('seedRefusal', () => {
  it('seeds development and test freely, with or without the shared password', () => {
    for (const env of ['development', 'test'])
      for (const password of [true, false])
        expect(seedRefusal(env, { deployedDemo: false, password })).toBeUndefined();
  });

  it('refuses a deployed database unless asked for a demo tenant, and then never with the shared password', () => {
    expect(seedRefusal('production', { deployedDemo: false, password: false })).toMatch(/--deployed-demo/);
    expect(seedRefusal('staging', { deployedDemo: false, password: false })).toMatch(/APP_ENV=staging/);
    expect(seedRefusal('production', { deployedDemo: true, password: true })).toMatch(
      /without SEED_PASSWORD/,
    );
    expect(seedRefusal('production', { deployedDemo: true, password: false })).toBeUndefined();
  });
});
