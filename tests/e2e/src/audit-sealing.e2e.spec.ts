import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditVerificationSchema } from '@ark-prudent/contracts';
import {
  type AuditRecord,
  computeAuditHash,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Audit sealing (ARK-40, ADR-039), end to end: the built worker seals the trail and the built API
 * checks the seals, both with the development key their test configuration defaults to (a
 * throwaway key would leave append-only seals in the shared database that nothing can check) and says how far the trail is sealed, and
 * a rewrite by the table owner that keeps the chain itself consistent is then reported broken.
 */
const PORT = 3243;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
let worker: Started;
const client = apiClient(API);
const verify = async () => {
  const res = await client.as(T, 'prudent-admin', '/v1/audit/verify');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AuditVerificationSchema.parse(res.body);
};
const repay = (reference: string) =>
  client.as(
    T,
    'prudent-analyst',
    `/v1/transactions/${sampleTransactionId(T, 'TX-HORIZON-SOYBEANS')}/repayments`,
    {
      method: 'POST',
      body: JSON.stringify({ amount: '100000', receivedOn: '2026-12-20', reference }),
    },
  );

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-sealing-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-sealing-secret-0123456789abcdefghijklmnopqr',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  if (worker) await worker.stop();
  await owner.$disconnect();
});

describe('sealing the audit trail', () => {
  it('reports an unsealed trail honestly before the worker has run', async () => {
    expect((await repay('SEAL-1')).status).toBe(201);
    const v = await verify();
    expect(v).toMatchObject({ intact: true, sealing: { configured: true, seals: 0, sealedThrough: null } });
    if (!v.intact) throw new Error('unreachable');
    expect(v.length).toBeGreaterThan(0);
    expect(v.sealing.unsealed).toBe(v.length);
  });

  it('is sealed by the worker, which logs each seal as a copy outside the database', async () => {
    worker = startProcess('apps/prudent-worker/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'info',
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
    const sealed = await verify();
    expect(sealed).toMatchObject({ intact: true, sealing: { configured: true } });
    if (!sealed.intact) throw new Error('unreachable');
    expect(sealed.sealing.sealedThrough).toBe(String(sealed.length));
    expect(worker.output()).toContain(T);
    expect(worker.output()).toContain('audit trail sealed');

    // A later entry is sealed by a later run.
    expect((await repay('SEAL-2')).status).toBe(201);
    await waitFor(
      async () => {
        const v = await verify();
        return v.intact && v.sealing.unsealed === 0 && v.length === sealed.length + 1;
      },
      'the new entry to be sealed',
      60_000,
    );
  });

  it('catches a rewrite that keeps the chain consistent, and says which sealed entry differs', async () => {
    await worker.stop(); // so the forged head is not itself sealed
    const rows = await owner.$queryRaw<
      {
        seq: bigint;
        id: string;
        event_type: string;
        payload: Record<string, unknown>;
        recorded_at: Date;
        prev_hash: string;
        hash: string;
      }[]
    >`SELECT seq, id::text, event_type, payload, recorded_at, prev_hash, hash
        FROM audit_events WHERE tenant_id = ${T}::uuid ORDER BY seq`;
    const target = rows.find((r) => r.event_type === 'repayment.recorded')!;
    let prev = rows[Number(target.seq) - 2]?.hash;
    await owner.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const r of rows.filter((x) => x.seq >= target.seq)) {
        const payload = r.seq === target.seq ? { ...r.payload, amount: '99999999900' } : r.payload;
        const record: Omit<AuditRecord, 'hash'> = {
          tenantId: T,
          seq: r.seq,
          id: r.id,
          eventType: r.event_type,
          payload,
          recordedAt: r.recorded_at,
          prevHash: prev ?? r.prev_hash,
        };
        const hash = computeAuditHash(record);
        await tx.$executeRaw`UPDATE audit_events SET payload = ${JSON.stringify(payload)}::jsonb,
            prev_hash = ${record.prevHash}, hash = ${hash} WHERE tenant_id = ${T}::uuid AND seq = ${r.seq}`;
        prev = hash;
      }
      await tx.$executeRaw`UPDATE audit_chain_heads SET last_hash = ${prev} WHERE tenant_id = ${T}::uuid`;
    });

    // The first seal at or after the edited entry is the one whose sealed head no longer matches.
    const broken = await verify();
    expect(broken).toMatchObject({ intact: false, reason: 'the record differs from what was sealed' });
    if (broken.intact) throw new Error('unreachable');
    expect(BigInt(broken.brokenAt)).toBeGreaterThanOrEqual(target.seq);
  });
});
