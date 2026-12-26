import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BODY_LIMIT_BYTES, REPORT_BODY_LIMIT_BYTES } from '@ark-prudent/contracts';
import { createDatabaseClient, sampleTransactionId, seedSampleData } from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Request body limits per route (ARK-39), against the built API. The single global 100 KB limit
 * refused a full monitoring report, which its contract allows at about 400 KB, while letting every
 * other route, signed in or not, buffer 100 KB. Assertions are on rows where a write is involved.
 */
const PORT = 3242;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const client = apiClient(API);
let api: Started;

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-body-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'e2e-body-evidence-')),
    PORT: String(PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-body-limits-secret-0123456789abcdefghij',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');
const reportsOf = async (transactionId: string) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM monitoring_reports WHERE transaction_id = ${transactionId}::uuid`
    )[0]!.n,
  );

/** Every field at its maximum, in multi-byte characters: the largest report the contract accepts. */
const full = (n: number) => '₦'.repeat(n);
const fullReport = () => ({
  periodStart: '2026-10-01',
  periodEnd: '2026-10-31',
  visitDates: Array.from({ length: 31 }, (_, d) => `2026-10-${String(d + 1).padStart(2, '0')}`),
  siteLocation: full(200),
  summary: full(5000),
  verifiedVolume: '999999999999999.999',
  findings: Array.from({ length: 50 }, () => ({
    category: 'procurement',
    severity: 'medium',
    note: full(2000),
    declaredQuantity: '100',
    verifiedQuantity: '80',
    unit: full(20),
    condition: full(500),
  })),
});

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${API}${path}`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', ...headers },
  });

describe('request body limits per route', () => {
  it('accepts the largest report the contract allows, which the old 100 KB limit refused', async () => {
    const body = JSON.stringify(fullReport());
    expect(Buffer.byteLength(body)).toBeGreaterThan(100 * 1024);
    const before = await reportsOf(ALPHA());
    const created = await client.as(T, 'prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, {
      method: 'POST',
      body,
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    expect(await reportsOf(ALPHA())).toBe(before + 1);
    const [row] = await owner.$queryRaw<{ summary: number; findings: number }[]>`
      SELECT length(summary)::int AS summary, jsonb_array_length(findings)::int AS findings
        FROM monitoring_reports WHERE id = ${created.body.id as string}::uuid`;
    expect(row).toEqual({ summary: 5000, findings: 50 });

    // The update route takes the same full content.
    const updated = await client.as(T, 'prudent-analyst', `/v1/reports/${created.body.id as string}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...fullReport(), summary: full(4999) + 'x' }),
    });
    expect(updated.status, JSON.stringify(updated.body).slice(0, 300)).toBe(200);
  });

  it('accepts a body escaped the way some clients send it: every non-ASCII character as \\uXXXX', async () => {
    // Python's json.dumps does this by default: the same value, twice the bytes of UTF-8.
    const alert = { title: 'é'.repeat(200), detail: 'é'.repeat(4000), severity: 'high' };
    const escaped = JSON.stringify(alert).replace(
      /[^\x20-\x7e]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
    expect(Buffer.byteLength(escaped)).toBeGreaterThan(16 * 1024);
    const res = await client.as(T, 'prudent-admin', `/v1/transactions/${ALPHA()}/alerts`, {
      method: 'POST',
      body: escaped,
    });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(201);
    expect(res.body.detail).toBe(alert.detail);
  });

  it('refuses a report body over its route limit with 413, and writes nothing', async () => {
    const before = await reportsOf(ALPHA());
    const res = await client.as(T, 'prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, {
      method: 'POST',
      body: JSON.stringify({ ...fullReport(), padding: 'x'.repeat(REPORT_BODY_LIMIT_BYTES) }),
    });
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      code: 'payload_too_large',
      meta: { limitBytes: REPORT_BODY_LIMIT_BYTES },
    });
    expect(res.body.message).toContain(`${REPORT_BODY_LIMIT_BYTES / 1024} KB`);
    expect(await reportsOf(ALPHA())).toBe(before);
  });

  it('holds every other route to the default: just over is 413, just under is read and validated', async () => {
    const close = `/v1/transactions/${ALPHA()}/close`;
    const over = await client.as(T, 'prudent-admin', close, {
      method: 'POST',
      body: JSON.stringify({ reason: 'x'.repeat(DEFAULT_BODY_LIMIT_BYTES) }),
    });
    expect(over.status).toBe(413);
    expect(over.body).toMatchObject({
      code: 'payload_too_large',
      meta: { limitBytes: DEFAULT_BODY_LIMIT_BYTES },
    });
    // Under the limit the body is parsed: the reason is too long for its schema, a field error.
    const under = await client.as(T, 'prudent-admin', close, {
      method: 'POST',
      body: JSON.stringify({ reason: 'x'.repeat(DEFAULT_BODY_LIMIT_BYTES - 100) }),
    });
    expect(under.status).toBe(400);
    expect(under.body.code).toBe('validation_failed');
    const [tx] = await owner.$queryRaw<{ status: string }[]>`
      SELECT status FROM transactions WHERE id = ${ALPHA()}::uuid`;
    expect(tx!.status).toBe('active');
  });

  it('holds a public route to the default too, and counts a chunked body without a length', async () => {
    const big = JSON.stringify({ email: 'a@example.com', password: 'x'.repeat(DEFAULT_BODY_LIMIT_BYTES) });
    const declared = await post('/v1/auth/sign-in', big);
    expect(declared.status).toBe(413);
    // A stream body is sent chunked: no Content-Length for the parser to refuse up front.
    const bytes = new TextEncoder().encode(big);
    const chunked = await fetch(`${API}/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new ReadableStream({
        start(c) {
          for (let i = 0; i < bytes.length; i += 1024) c.enqueue(bytes.slice(i, i + 1024));
          c.close();
        },
      }),
      duplex: 'half',
    });
    expect(chunked.status).toBe(413);
  });

  it('refuses a signed-out caller before reading its body', async () => {
    const res = await post(
      `/v1/transactions/${ALPHA()}/close`,
      JSON.stringify({ reason: 'x'.repeat(2_000_000) }),
    );
    expect(res.status).toBe(401);
  });

  it('takes JSON only on a JSON route: form, text and multipart bodies are 415', async () => {
    const close = `/v1/transactions/${ALPHA()}/close`;
    for (const [type, body] of [
      ['application/x-www-form-urlencoded', 'reason=Repaid'],
      ['text/plain', '{"reason":"Repaid"}'],
      [
        'multipart/form-data; boundary=x',
        '--x\r\nContent-Disposition: form-data; name="reason"\r\n\r\nRepaid\r\n--x--\r\n',
      ],
    ]) {
      const res = await client.as(T, 'prudent-admin', close, {
        method: 'POST',
        body,
        headers: { 'content-type': type },
      });
      expect(res.status, type).toBe(415);
      expect(res.body.code).toBe('unsupported_media_type');
    }
  });
});
