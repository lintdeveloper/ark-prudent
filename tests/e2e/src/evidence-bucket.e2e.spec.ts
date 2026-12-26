import { createHash, randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MonitoringReportSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Evidence in an S3-compatible bucket (ADR-032): the built API with EVIDENCE_STORAGE=s3, against the
 * local S3 server that stands in for Cloudflare R2. The bytes go to the bucket under the tenant and
 * their hash, come back to an investor intact, and a file changed inside the bucket is refused.
 *
 * The same test runs against a real bucket when S3_TEST_ENDPOINT, S3_TEST_BUCKET,
 * S3_TEST_ACCESS_KEY_ID and S3_TEST_SECRET_ACCESS_KEY are set (S3_TEST_FORCE_PATH_STYLE=false for
 * R2's virtual-hosted style). It deletes what it wrote under its own tenant afterwards.
 */
const PORT = 3204;
const API = `http://127.0.0.1:${PORT}`;
const ENDPOINT = process.env.S3_TEST_ENDPOINT ?? 'http://127.0.0.1:9090';
const LOCAL = !process.env.S3_TEST_ENDPOINT;
const BUCKET = process.env.S3_TEST_BUCKET ?? 'prudent-evidence';
const KEYS = {
  accessKeyId: process.env.S3_TEST_ACCESS_KEY_ID ?? 'test',
  secretAccessKey: process.env.S3_TEST_SECRET_ACCESS_KEY ?? 'test',
};
const PATH_STYLE = (process.env.S3_TEST_FORCE_PATH_STYLE ?? 'true') === 'true';
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const bucket = new S3Client({
  endpoint: ENDPOINT,
  region: 'auto',
  forcePathStyle: PATH_STYLE,
  credentials: KEYS,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
const T1 = randomUUID();
let api: Started;
const client = apiClient(API);

const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T1, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const report = (body: unknown) => MonitoringReportSchema.parse(body);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const objectBytes = async (key: string) =>
  Buffer.from(
    await (
      await bucket.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
    ).Body!.transformToByteArray(),
  );

// A real JPEG header, made unique per run so the bucket never already holds it.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`bay 3 ${randomUUID()}`)]);

function upload(reportId: string, bytes: Buffer) {
  const form = new FormData();
  form.append('kind', 'photo');
  form.append('file', new Blob([new Uint8Array(bytes)]), 'bay-3.jpg');
  return call('prudent-analyst', `/v1/reports/${reportId}/evidence`, { method: 'POST', body: form });
}

beforeAll(async () => {
  if (LOCAL) await waitFor(httpOk(`${ENDPOINT}/${BUCKET}`), 'the local S3 server (docker compose s3)');
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-bucket-${T1.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-bucket-secret-0123456789abcdefghijklmnopqrs',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    // No EVIDENCE_DIR: if the API fell back to disk, nothing would reach the bucket and this fails.
    EVIDENCE_STORAGE: 's3',
    S3_ENDPOINT: ENDPOINT,
    S3_BUCKET: BUCKET,
    S3_ACCESS_KEY_ID: KEYS.accessKeyId,
    S3_SECRET_ACCESS_KEY: KEYS.secretAccessKey,
    S3_FORCE_PATH_STYLE: String(PATH_STYLE),
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  // Leave nothing behind: this tenant's objects only.
  const left = await bucket.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `${T1}/` }));
  const keys = (left.Contents ?? []).map((o) => ({ Key: o.Key! }));
  if (keys.length) await bucket.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys } }));
  await owner.$disconnect();
  bucket.destroy();
});

describe('evidence in the bucket', () => {
  it('is stored under its tenant and hash, read back intact, kept once, and refused once changed', async () => {
    const created = await post(
      'prudent-analyst',
      `/v1/transactions/${sampleTransactionId(T1, 'TX-ALPHA-SESAME')}/reports`,
      {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-20',
        visitDates: ['2026-12-18'],
        siteLocation: 'Dawanau grain market warehouse, Kano',
        summary: 'Procurement is behind plan.',
        verifiedVolume: '80',
        findings: [],
      },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const r = report(created.body);

    const up = await upload(r.id, JPEG);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const [evidence] = report(up.body).evidence;
    expect(evidence!.sha256).toBe(sha(JPEG));

    // In the bucket, at <tenant>/<aa>/<sha256>, byte for byte.
    const key = `${T1}/${sha(JPEG).slice(0, 2)}/${sha(JPEG)}`;
    expect(await objectBytes(key)).toEqual(JPEG);

    // The same file again: still one object.
    expect((await upload(r.id, JPEG)).status).toBe(201);
    const listed = await bucket.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `${T1}/` }));
    expect(listed.Contents?.map((o) => o.Key)).toEqual([key]);

    // Published, the investor who funded Alpha downloads exactly those bytes, through the API.
    expect((await post('prudent-analyst', `/v1/reports/${r.id}/submit`)).status).toBe(200);
    expect(
      (await post('prudent-verifier', `/v1/reports/${r.id}/publish`, { issuesFound: true })).status,
    ).toBe(200);
    const path = `/v1/reports/${r.id}/evidence/${evidence!.id}/content`;
    const file = await client.raw(T1, 'investor-a', path);
    expect(file.status).toBe(200);
    expect(sha(Buffer.from(await file.arrayBuffer()))).toBe(sha(JPEG));

    // Someone with bucket access swaps the object. The API refuses it rather than serving it.
    const forged = Buffer.concat([JPEG, Buffer.from(' altered')]);
    await bucket.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: forged }));
    const refused = await client.raw(T1, 'investor-a', path);
    expect(refused.status).toBe(500);
    expect(Buffer.from(await refused.arrayBuffer()).includes(Buffer.from(' altered'))).toBe(false);

    // Uploading the original again repairs the stored copy, and the investor reads it again.
    const second = await post(
      'prudent-analyst',
      `/v1/transactions/${sampleTransactionId(T1, 'TX-ALPHA-SESAME')}/reports`,
      {
        periodStart: '2026-12-21',
        periodEnd: '2026-12-24',
        visitDates: ['2026-12-23'],
        siteLocation: 'Dawanau grain market warehouse, Kano',
        summary: 'Follow-up visit.',
        verifiedVolume: '80',
        findings: [],
      },
    );
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await upload(report(second.body).id, JPEG)).status).toBe(201);
    expect(await objectBytes(key)).toEqual(JPEG);
    expect((await client.raw(T1, 'investor-a', path)).status).toBe(200);
  });
});
