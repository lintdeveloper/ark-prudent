// node --test scripts/  — the credentials file as `pnpm demo:credentials` writes it (ARK-32).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCredentials } from './demo-check.mjs';

const FILE = `# Demo credentials. Never commit this file.
# Each account signs in only on its own portal.

[prudent-admin]
name     = Prudent Admin
role     = prudent_admin
portal   = admin https://admin.example.test
email    = admin@demo.arkprudent.app
password = abcdef-ghjkmn-pqrstu-vwxyz2

[investor-a]
name     = Investor A User
role     = investor
portal   = investor
email    = investor.a@demo.arkprudent.app
password = a=b-c#d-efghij-kmnpqr
`;

test('reads each account with its own portal, ignoring the URL after it', () => {
  assert.deepEqual(parseCredentials(FILE), [
    {
      key: 'prudent-admin',
      email: 'admin@demo.arkprudent.app',
      portal: 'admin',
      password: 'abcdef-ghjkmn-pqrstu-vwxyz2',
    },
    {
      key: 'investor-a',
      email: 'investor.a@demo.arkprudent.app',
      portal: 'investor',
      password: 'a=b-c#d-efghij-kmnpqr',
    },
  ]);
});

test('skips a section missing its password rather than check it with an empty one', () => {
  assert.deepEqual(parseCredentials('[x]\nemail = a@b.c\nportal = admin\n'), []);
});
