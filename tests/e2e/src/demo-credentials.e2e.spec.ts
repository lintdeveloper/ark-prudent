import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SAMPLE_USERS, createDatabaseClient, sampleUserEmail, seedSampleData } from '@ark-prudent/database';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';

/**
 * ARK-32: the demo accounts a reviewer is given. `pnpm demo:credentials` is run here as built, the
 * way it runs against a deployed database, and `pnpm demo:check` then proves the acceptance
 * against real portals: each account signs in only on its own portal, and the two investors see
 * different books.
 */
const run = promisify(execFile);
const API_PORT = 3233;
const API = `http://127.0.0.1:${API_PORT}`;
const URLS = {
  ADMIN_PORTAL_URL: 'http://127.0.0.1:3234',
  INVESTOR_PORTAL_URL: 'http://127.0.0.1:3235',
  INVESTEE_PORTAL_URL: 'http://127.0.0.1:3236',
};
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
/** A bystander tenant: rotating T must not touch it. */
const U = randomUUID();
const client = apiClient(API);
let api: Started;
let portals: Started[] = [];
let dir: string;

/** Runs a built CLI to completion; a non-zero exit is returned, not thrown. */
async function cli(file: string, args: string[], env: Record<string, string>) {
  try {
    const { stdout, stderr } = await run('node', [file, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
    });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? -1, out: (err.stdout ?? '') + (err.stderr ?? '') };
  }
}
const rotate = (args: string[], tenant = T) =>
  cli('packages/database/dist/cli/demo-credentials.js', args, {
    SEED_TENANT_ID: tenant,
    INIT_CWD: REPO_ROOT,
    ...URLS,
  });
const demoCheck = (file: string) =>
  cli('scripts/demo-check.mjs', ['--file', file], { INIT_CWD: REPO_ROOT, ...URLS });

/** Sign in at the API; the status says whether the password is right. */
const signInStatus = (email: string, password: string) =>
  client
    .send('/v1/auth/sign-in', { method: 'POST', body: JSON.stringify({ email, password }) })
    .then((r) => r.status);

type Cred = { key: string; email: string; portal: string; password: string; role: string };
function parse(text: string): Cred[] {
  return text
    .split(/\n(?=\[)/)
    .filter((b) => b.startsWith('['))
    .map((b) => {
      const f = new Map<string, string>([...b.matchAll(/^(\w+)\s*=\s*(.*)$/gm)].map((m) => [m[1]!, m[2]!]));
      return {
        key: /^\[(.+)\]/.exec(b)![1]!,
        email: f.get('email') ?? '',
        portal: f.get('portal') ?? '',
        password: f.get('password') ?? '',
        role: f.get('role') ?? '',
      };
    });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'e2e-demo-credentials-'));
  await seedSampleData(owner, T, `e2e-demo-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  await seedSampleData(owner, U, `e2e-demo-bystander-${U.slice(0, 8)}`, {
    passwordHash: await runPasswordHash(),
  });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    EVIDENCE_DIR: dir,
    PORT: String(API_PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-demo-secret-0123456789abcdefghijklmnopqr',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
  portals = (
    [
      ['prudent-admin-portal', 3234],
      ['investor-portal', 3235],
      ['investee-portal', 3236],
    ] as const
  ).map(([name, port]) => {
    const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
    if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
    return startProcess(entry, {
      APP_ENV: 'test',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      PRUDENT_API_URL: API,
    });
  });
  await Promise.all(Object.values(URLS).map((u) => waitFor(httpOk(`${u}/api/health`), u)));
});
afterAll(async () => {
  await Promise.all(portals.map((p) => p.stop()));
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('demo credentials (ARK-32)', () => {
  it('gives every demo account its own password, ends its sessions, and touches no other tenant', async () => {
    // A session opened with the old (shared) password, before the rotation.
    const before = await client.signIn(sampleUserEmail(T, 'investor-a'));
    expect((await client.send('/v1/me', {}, before)).status).toBe(200);

    // Horizon's login has a credential row the reset flow made, not the seed's: another row id.
    const horizon = await owner.$queryRaw<{ id: string }[]>`
      UPDATE auth_account SET id = gen_random_uuid()
       WHERE account_id = (SELECT id::text FROM auth_user WHERE email = ${sampleUserEmail(T, 'horizon-user')})
         AND provider_id = 'credential'
       RETURNING id::text`;
    expect(horizon).toHaveLength(1);

    const file = join(dir, 'demo-credentials.txt');
    const done = await rotate(['--out', file]);
    expect(done.code, done.out).toBe(0);
    expect(done.out).toContain('8 demo accounts');

    const creds = parse(await readFile(file, 'utf8'));
    expect(creds.map((c) => c.key).sort()).toEqual(SAMPLE_USERS.map((u) => u.key).sort());
    expect(new Set(creds.map((c) => c.password)).size).toBe(creds.length);
    for (const c of creds) {
      expect(c.password.length).toBeGreaterThanOrEqual(12);
      expect(done.out).not.toContain(c.password);
    }
    expect(creds.find((c) => c.key === 'investor-b')?.portal).toBe(`investor ${URLS.INVESTOR_PORTAL_URL}`);
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    // The new password works, the shared one no longer does, and the old session has ended.
    const a = creds.find((c) => c.key === 'investor-a')!;
    expect(await signInStatus(a.email, a.password)).toBe(200);
    expect(await signInStatus(a.email, RUN_PASSWORD)).toBe(401);
    expect((await client.send('/v1/me', {}, before)).status).toBe(401);
    // Another tenant's accounts keep their password.
    expect(await signInStatus(sampleUserEmail(U, 'investor-a'), RUN_PASSWORD)).toBe(200);

    // The reset-made credential was updated in place, not duplicated, and the new password works.
    const h = creds.find((c) => c.key === 'horizon-user')!;
    expect(await signInStatus(h.email, h.password)).toBe(200);
    expect(
      await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM auth_account a JOIN auth_user u ON u.id::text = a.account_id
         WHERE u.email = ${h.email} AND a.provider_id = 'credential'`,
    ).toEqual([{ n: 1n }]);

    // A second run without --force refuses and changes nothing: the file may be the only copy.
    const again = await rotate(['--out', file]);
    expect(again.code).toBe(1);
    expect(again.out).toContain('pass --force');
    expect(parse(await readFile(file, 'utf8'))).toEqual(creds);
    expect(await signInStatus(a.email, a.password)).toBe(200);

    // If the file cannot be put in place after the passwords changed, the temp copy is kept and named.
    const kept = await rotate(['--force', '--out', dir]);
    expect(kept.code).toBe(1);
    const temp = /they are kept in (\S+)$/m.exec(kept.out)?.[1];
    expect(temp, kept.out).toBeDefined();
    const live = parse(await readFile(temp!, 'utf8'));
    const liveA = live.find((c) => c.key === 'investor-a')!;
    expect(liveA.password).not.toBe(a.password);
    expect(await signInStatus(a.email, liveA.password)).toBe(200);
    // Put the file back in step with the database for the checks below.
    await writeFile(file, await readFile(temp!, 'utf8'));
    creds.splice(0, creds.length, ...live);

    // A tenant without the sample accounts is refused, and no file is left behind.
    const empty = join(dir, 'empty.txt');
    const none = await rotate(['--out', empty], randomUUID());
    expect(none.code).toBe(1);
    expect(none.out).toContain('seed the sample book first');
    expect(existsSync(empty)).toBe(false);

    // demo:check against the running portals: every account only on its own portal, and the
    // investors' books disjoint.
    const checked = await demoCheck(file);
    expect(checked.code, checked.out).toBe(0);
    expect(checked.out).toContain('all checks passed');
    expect(checked.out).toMatch(/Investor A sees 2 transactions, Investor B 1, none in common/);
    for (const c of creds) {
      expect(checked.out).toContain(`ok   ${c.key} signs in on ${c.portal.split(' ')[0]}`);
      expect(checked.out).not.toContain(c.password);
    }

    // The check can fail: an investor listed under the admin portal is caught both ways.
    const wrong = join(dir, 'wrong.txt');
    await writeFile(
      wrong,
      (await readFile(file, 'utf8')).replace(
        `portal   = investor ${URLS.INVESTOR_PORTAL_URL}\nemail    = ${a.email}`,
        `portal   = admin\nemail    = ${a.email}`,
      ),
    );
    const caught = await demoCheck(wrong);
    expect(caught.code).toBe(1);
    expect(caught.out).toContain('investor-a cannot sign in on its own admin portal');
    expect(caught.out).toContain('investor-a was not refused on investor');
  });
});
