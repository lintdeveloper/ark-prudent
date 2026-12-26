#!/usr/bin/env node
// `pnpm demo:check [-- --file demo-credentials.txt]`: prove ARK-32's acceptance against running
// portals, local or deployed, through the same forms a browser posts:
//   1. every account signs in on its own portal and reaches its dashboard;
//   2. every account is refused on the other two portals (wrong_portal), with no session cookie;
//   3. Investor A and Investor B each see transactions, and none in common.
// Reads the file `pnpm demo:credentials` wrote; never prints a password.
// Portal URLs: ADMIN_PORTAL_URL, INVESTOR_PORTAL_URL, INVESTEE_PORTAL_URL.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The credentials file: `[key]` sections of `field = value` lines; `#` comments. */
export function parseCredentials(text) {
  const out = [];
  let cur;
  const flush = () => {
    if (cur?.email && cur.portal && cur.password)
      out.push({ key: cur.key, email: cur.email, portal: cur.portal.split(' ')[0], password: cur.password });
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const section = /^\[(.+)\]$/.exec(line);
    if (section) {
      flush();
      cur = { key: section[1] };
    } else {
      const kv = /^(\w+)\s*=\s*(.*)$/.exec(line);
      if (kv && cur) cur[kv[1]] = kv[2];
    }
  }
  flush();
  return out;
}

const cookieOf = (res) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => /^ark_[a-z]+_session=./.test(c));

async function signIn(base, email, password) {
  const res = await fetch(`${base}/auth/sign-in`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: new URL(base).origin },
    body: new URLSearchParams({ email, password }),
  });
  const location = res.headers.get('location') ?? '';
  const error = location ? new URL(location, base).searchParams.get('error') : null;
  return { status: res.status, location, error, cookie: cookieOf(res) };
}

async function signOut(base, cookie) {
  await fetch(`${base}/auth/sign-out`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: new URL(base).origin, cookie },
  }).catch(() => undefined);
}

/** The transaction ids a signed-in member's list links to. */
async function transactionIds(base, cookie) {
  const res = await fetch(`${base}/transactions`, { headers: { cookie }, redirect: 'manual' });
  if (res.status !== 200) throw new Error(`GET ${base}/transactions answered ${res.status}`);
  return new Set(
    [...(await res.text()).matchAll(/href="\/transactions\/([0-9a-f-]{36})"/g)].map((m) => m[1]),
  );
}

export async function check(creds, urls, log = console.log) {
  const failures = [];
  const fail = (msg) => {
    failures.push(msg);
    log(`  FAIL ${msg}`);
  };
  const portals = Object.keys(urls);
  const seen = {};
  for (const c of creds) {
    for (const p of portals) {
      const r = await signIn(urls[p], c.email, c.password);
      if (r.error === 'rate_limited')
        throw new Error('the API is rate-limiting sign-ins from here; wait and run it again');
      if (p === c.portal) {
        if (r.status !== 303 || r.error || !r.cookie) {
          fail(`${c.key} cannot sign in on its own ${p} portal (${r.status} ${r.location || '-'})`);
          continue;
        }
        const home = await fetch(`${urls[p]}/`, { headers: { cookie: r.cookie }, redirect: 'manual' });
        if (home.status !== 200) fail(`${c.key}'s dashboard on ${p} answered ${home.status}`);
        else log(`  ok   ${c.key} signs in on ${p}`);
        if (c.key === 'investor-a' || c.key === 'investor-b')
          seen[c.key] = await transactionIds(urls[p], r.cookie);
        await signOut(urls[p], r.cookie);
      } else if (r.error === 'wrong_portal' && !r.cookie) {
        log(`  ok   ${c.key} refused on ${p}`);
      } else {
        fail(
          `${c.key} was not refused on ${p} (${r.status} ${r.location || '-'}${r.cookie ? ', got a session cookie' : ''})`,
        );
        if (r.cookie) await signOut(urls[p], r.cookie);
      }
    }
  }
  const a = seen['investor-a'];
  const b = seen['investor-b'];
  if (!a || !b) fail('Investor A and Investor B must both be in the file and sign in to compare their books');
  else {
    const shared = [...a].filter((id) => b.has(id));
    if (a.size === 0 || b.size === 0) fail(`an investor sees no transactions (A: ${a.size}, B: ${b.size})`);
    else if (shared.length) fail(`Investor A and Investor B both see ${shared.join(', ')}`);
    else log(`  ok   Investor A sees ${a.size} transactions, Investor B ${b.size}, none in common`);
  }
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--file');
  const file = resolve(
    process.env.INIT_CWD ?? process.cwd(),
    i === -1 ? 'demo-credentials.txt' : process.argv[i + 1],
  );
  const urls = {
    admin: process.env.ADMIN_PORTAL_URL,
    investor: process.env.INVESTOR_PORTAL_URL,
    investee: process.env.INVESTEE_PORTAL_URL,
  };
  const missing = Object.entries(urls)
    .filter(([, v]) => !v)
    .map(([k]) => `${k.toUpperCase()}_PORTAL_URL`);
  if (missing.length) {
    console.error(`set ${missing.join(', ')}`);
    process.exit(2);
  }
  const creds = parseCredentials(readFileSync(file, 'utf8'));
  if (creds.length === 0) {
    console.error(`${file} has no accounts`);
    process.exit(2);
  }
  console.log(`checking ${creds.length} accounts against ${Object.values(urls).join(', ')}`);
  check(creds, urls).then(
    (failures) => {
      console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed');
      process.exit(failures.length ? 1 : 0);
    },
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(2);
    },
  );
}
