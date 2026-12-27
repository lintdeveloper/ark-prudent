import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditVerificationSchema } from '@ark-prudent/contracts';
import {
  createDatabaseClient,
  developmentAuditSealKey,
  sampleTransactionId,
  sampleUserEmail,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { sessionCookie } from './portal-forms';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';

/**
 * The audit export (ADR-042), end to end: the built worker seals the trail, a Prudent administrator
 * downloads the export from the built API (and through the built admin portal), and the BUILT
 * offline verifier, run with no database and no network configuration, accepts it. One byte changed
 * in the file is then reported at the entry it belongs to. Every other role is refused.
 */
const PORT = 3256;
const ADMIN_PORTAL = 3257;
const API = `http://127.0.0.1:${PORT}`;
const PORTAL = `http://127.0.0.1:${ADMIN_PORTAL}`;
const VERIFIER = 'packages/database/dist/cli/audit-verify-export.js';
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const dev = developmentAuditSealKey();
let api: Started;
let worker: Started | undefined;
let dir: string;
const client = apiClient(API);

const verify = async () => {
  const res = await client.as(T, 'prudent-admin', '/v1/audit/verify');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AuditVerificationSchema.parse(res.body);
};
const repay = (reference: string, amount: string) =>
  client.as(
    T,
    'prudent-analyst',
    `/v1/transactions/${sampleTransactionId(T, 'TX-HORIZON-SOYBEANS')}/repayments`,
    {
      method: 'POST',
      body: JSON.stringify({ amount, receivedOn: '2026-12-20', reference }),
    },
  );
/** POST /v1/audit/export as a seeded person, without the envelope check: a 200 is a file. */
const exportAs = async (person: Parameters<typeof sampleUserEmail>[1]) =>
  fetch(`${API}/v1/audit/export`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await client.signIn(sampleUserEmail(T, person))}` },
  });
/**
 * The built verifier as an auditor runs it: a process with PATH and nothing else, so no database
 * URL, no key and no API address can reach it from this environment.
 */
const verifier = (file: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [VERIFIER, file, ...args], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const save = async (name: string, text: string) => {
  const file = join(dir, name);
  await writeFile(file, text);
  return file;
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'e2e-audit-export-'));
  await seedSampleData(owner, T, `e2e-export-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-export-secret-0123456789abcdefghijklmnopqrs',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  if (worker) await worker.stop();
  await owner.$disconnect();
});

describe('the audit export, verified offline', () => {
  let text: string;
  let file: string;

  it('is downloaded by an administrator once the worker has sealed the trail, and recorded', async () => {
    expect((await repay('EXPORT-1', '1234567')).status).toBe(201);
    expect((await repay('EXPORT-2', '7654321')).status).toBe(201);
    worker = startProcess('apps/prudent-worker/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'warn',
      DATABASE_URL: process.env.WORKER_DATABASE_URL,
      MARKET_DATA_MODE: 'snapshot',
      OUTBOX_POLL_INTERVAL_MS: '60000',
      AUDIT_SEAL_INTERVAL_MS: '300',
    });
    await waitFor(
      async () => {
        const v = await verify();
        return v.intact && v.length > 0 && v.sealing.unsealed === 0;
      },
      'the trail to be sealed',
      60_000,
    );
    await worker.stop(); // so the export record stays unsealed, and the verdict says so
    worker = undefined;
    const before = await verify();
    if (!before.intact) throw new Error('trail broken before export');

    const res = await exportAs('prudent-admin');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename*=UTF-8''audit-export-${T}-${new Date().toISOString().slice(0, 10)}.jsonl`,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    text = await res.text();
    file = await save('export.jsonl', text);

    // The export is in the trail it exported: its last record, naming the administrator.
    const lines = text
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({
      type: 'header',
      tenantId: T,
      exportedBy: { userId: sampleUserId(T, 'prudent-admin') },
    });
    const records = lines.filter((l) => l.type === 'record');
    expect(records).toHaveLength(before.length + 1);
    expect(records.at(-1)).toMatchObject({
      eventType: 'audit.exported',
      payload: { byUserId: sampleUserId(T, 'prudent-admin') },
    });
    const listed = await client.as(T, 'prudent-admin', '/v1/audit?type=audit.exported');
    expect(listed.items).toHaveLength(1);
    const after = await verify();
    expect(after).toMatchObject({ intact: true, length: before.length + 1 });
  });

  it('passes the built verifier with Prudent’s key, with no database or network configured', () => {
    const r = verifier(file, '--public-key', dev.publicKey);
    expect(r.code, r.out + r.err).toBe(0);
    const records = text.trimEnd().split('\n').length - 2 - (text.match(/"type":"seal"/g) ?? []).length;
    expect(r.out).toContain(`Tenant ${T}`);
    expect(r.out).toContain(`Chain intact through seq ${records}`);
    // Sealed up to the export's own record, which the stopped worker never sealed (a worker outside
    // this run, sharing the database, could have; hence at least, not exactly).
    const sealedThrough = Number(/Sealed through seq (\d+) at /.exec(r.out)?.[1]);
    expect(sealedThrough).toBeGreaterThanOrEqual(records - 1);
    expect(r.out).toContain('VERIFIED');
    // Passing the development key is allowed in a test, and called out for what it is.
    expect(r.err).toContain('published DEVELOPMENT key');
  });

  it('is not verified on the strength of the key inside the file', () => {
    const none = verifier(file);
    expect(none.code).toBe(2);
    expect(none.out).toContain('NOT VERIFIED');
    const otherKey = (
      generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }) as Buffer
    ).toString('base64');
    const wrong = verifier(file, '--public-key', otherKey);
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain('a key you did not pass as trusted');
  });

  it('fails at the right entry when one byte of the downloaded file is changed', async () => {
    // The first repayment's amount, 1234567 → 1234568: still valid JSON, a different record.
    const at = text.indexOf('"amount":"1234567"');
    expect(at).toBeGreaterThan(0);
    const pos = at + '"amount":"123456'.length;
    const tampered = `${text.slice(0, pos)}8${text.slice(pos + 1)}`;
    expect(tampered.length).toBe(text.length);
    const lineNo = text.slice(0, at).split('\n').length;
    const seq = (JSON.parse(text.split('\n')[lineNo - 1]!) as { seq: string }).seq;
    const r = verifier(await save('tampered.jsonl', tampered), '--public-key', dev.publicKey);
    expect(r.code).toBe(1);
    expect(r.out).toBe(`BROKEN at seq ${seq}, line ${lineNo}: hash does not match content\n`);

    const cut = verifier(
      await save('cut.jsonl', text.slice(0, text.length - 30)),
      '--public-key',
      dev.publicKey,
    );
    expect(cut.code).toBe(2);
    expect(cut.err).toContain('NOT CHECKED');
  });

  it('is refused to every other role, and records nothing for them', async () => {
    for (const person of ['prudent-analyst', 'prudent-verifier', 'investor-a', 'alpha-user'] as const) {
      const res = await exportAs(person);
      expect(res.status, person).toBe(403);
      expect(((await res.json()) as { status: boolean }).status).toBe(false);
    }
    const anonymous = await fetch(`${API}/v1/audit/export`, { method: 'POST' });
    expect(anonymous.status).toBe(401);
    const listed = await client.as(T, 'prudent-admin', '/v1/audit?type=audit.exported');
    expect(listed.items).toHaveLength(1);
  });
});

describe('the admin portal’s Download export', () => {
  let portal: Started;
  const entry = 'apps/prudent-admin-portal/.next/standalone/apps/prudent-admin-portal/server.js';

  beforeAll(async () => {
    if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
    portal = startProcess(entry, {
      APP_ENV: 'test',
      PORT: String(ADMIN_PORTAL),
      HOSTNAME: '127.0.0.1',
      PRUDENT_API_URL: API,
    });
    await waitFor(httpOk(`${PORTAL}/api/health`), 'prudent-admin-portal');
  });
  afterAll(async () => {
    await portal.stop();
  });

  const signIn = async (person: Parameters<typeof sampleUserEmail>[1]) =>
    sessionCookie(
      await fetch(`${PORTAL}/auth/sign-in`, {
        method: 'POST',
        redirect: 'manual',
        headers: { origin: PORTAL },
        body: new URLSearchParams({ email: sampleUserEmail(T, person), password: RUN_PASSWORD }),
      }),
    )!;
  const download = (cookie: string, origin: string | null = PORTAL) =>
    fetch(`${PORTAL}/audit/export`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, ...(origin ? { origin } : {}) },
    });

  it('offers the export on the audit page and serves a file the verifier accepts', async () => {
    const admin = await signIn('prudent-admin');
    const page = await fetch(`${PORTAL}/audit`, { headers: { cookie: admin } });
    const html = await page.text();
    expect(html).toContain('Download export');
    expect(html).toContain('action="/audit/export"');
    expect(html).toContain('audit:verify-export');

    const res = await download(admin);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain(`audit-export-${T}-`);
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    const saved = await save('portal.jsonl', await res.text());
    // The API export earlier in this file is after the last seal (the worker was stopped), so the
    // verifier will not call this file VERIFIED unless the auditor accepts that one record.
    const strict = verifier(saved, '--public-key', dev.publicKey);
    expect(strict.code, strict.out + strict.err).toBe(2);
    expect(strict.out).toContain('NOT FULLY VERIFIED');
    const r = verifier(saved, '--public-key', dev.publicKey, '--max-unsealed', '1');
    expect(r.code, r.out + r.err).toBe(0);
  });

  it('refuses a post from another site, and anyone but an administrator', async () => {
    const admin = await signIn('prudent-admin');
    const before = (await client.as(T, 'prudent-admin', '/v1/audit?type=audit.exported')).items.length;
    expect((await download(admin, 'https://evil.example')).status).toBe(403);
    expect((await download(admin, null)).status).toBe(403);
    expect((await download(await signIn('prudent-analyst'))).status).toBe(403);
    const after = (await client.as(T, 'prudent-admin', '/v1/audit?type=audit.exported')).items.length;
    expect(after).toBe(before);
  });
});
