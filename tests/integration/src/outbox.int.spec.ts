import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimOutboxBatch,
  enqueueOutboxEvent,
  markOutboxFailed,
  markOutboxPublished,
  recordInboxReceipt,
  tenantScope,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner, worker } from './clients';

const ownerDb = owner();
const appDb = app();
const w1 = worker();
const w2 = worker();
let tenant: string;

beforeAll(async () => {
  // Earlier runs may have left pending events; park them so claims below see only this run's.
  await ownerDb.$executeRaw`UPDATE outbox_events SET status = 'dead' WHERE status = 'pending'`;
  tenant = await newTenant(ownerDb, 'outbox');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), w1.$disconnect(), w2.$disconnect()]);
});

async function enqueue(
  n: number,
  rollback = false,
  payload: (id: string) => Record<string, unknown> = (id) => ({ approvalId: id }),
): Promise<string[]> {
  const ids = Array.from({ length: n }, () => randomUUID());
  await withTenantTx(appDb, tenantScope(tenant), async (tx) => {
    for (const id of ids) {
      await enqueueOutboxEvent(tx, {
        id,
        type: 'risk_alert.raised',
        schemaVersion: 1,
        tenantId: tenant,
        occurredAt: new Date().toISOString(),
        correlationId: 'it',
        payload: payload(id),
      });
    }
    if (rollback) throw new Error('rolled back');
  }).catch((e: unknown) => {
    if (!rollback) throw e;
  });
  return ids;
}

const payloadOf = async (id: string) =>
  (
    await ownerDb.$queryRaw<{ payload: unknown }[]>`
      SELECT envelope->'payload' AS payload FROM outbox_events WHERE id = ${id}::uuid`
  )[0]?.payload;

const statusOf = async (id: string) =>
  (
    await ownerDb.$queryRaw<
      { status: string; attempts: number }[]
    >`SELECT status, attempts FROM outbox_events WHERE id = ${id}::uuid`
  )[0];

describe('transactional outbox', () => {
  it('an event enqueued in a rolled-back transaction never exists', async () => {
    const [id] = await enqueue(1, true);
    expect(await statusOf(id!)).toBeUndefined();
  });

  it('two workers claiming concurrently get disjoint batches that cover every event (SKIP LOCKED)', async () => {
    const ids = await enqueue(40);
    const [x, y] = await Promise.all([
      claimOutboxBatch(w1, { workerId: 'w1', batchSize: 25, leaseMs: 30_000 }),
      claimOutboxBatch(w2, { workerId: 'w2', batchSize: 25, leaseMs: 30_000 }),
    ]);
    const claimed = [...x, ...y].map((e) => e.id);
    expect(new Set(claimed).size).toBe(claimed.length); // no event claimed twice
    expect(new Set(claimed)).toEqual(new Set(ids)); // none missed
    for (const e of x) await markOutboxPublished(w1, e.id, 'w1');
    for (const e of y) await markOutboxPublished(w2, e.id, 'w2');
  });

  it('a claimed event is not re-claimed while its lease is live, and is fenced to its holder', async () => {
    const [id] = await enqueue(1);
    const [claimed] = await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 });
    expect(claimed?.id).toBe(id);
    expect(await claimOutboxBatch(w2, { workerId: 'w2', batchSize: 10, leaseMs: 30_000 })).toEqual([]);
    expect(await markOutboxPublished(w2, id!, 'w2')).toBe(false); // not the lease holder
    expect(await markOutboxPublished(w1, id!, 'w1')).toBe(true);
    expect(await statusOf(id!)).toMatchObject({ status: 'published' });
  });

  it('an expired lease makes the event claimable again (crashed worker)', async () => {
    const [id] = await enqueue(1);
    await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 1_000 });
    await new Promise((r) => setTimeout(r, 1_100));
    const [reclaimed] = await claimOutboxBatch(w2, { workerId: 'w2', batchSize: 10, leaseMs: 30_000 });
    expect(reclaimed).toMatchObject({ id, attempts: 2 });
    await markOutboxPublished(w2, id!, 'w2');
  });

  it('retries a failed event and parks it as dead at the attempt limit', async () => {
    const [id] = await enqueue(1);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const [e] = await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 });
      expect(e?.attempts).toBe(attempt);
      const outcome = await markOutboxFailed(w1, id!, 'w1', {
        error: `boom ${attempt}`,
        maxAttempts: 3,
        retryDelayMs: 0,
      });
      expect(outcome).toBe(attempt < 3 ? 'retry_scheduled' : 'dead_lettered');
    }
    expect(await statusOf(id!)).toMatchObject({ status: 'dead', attempts: 3 });
    expect(await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 })).toEqual([]);
  });

  it('a dead event keeps no email link: the credential in it is dropped, the rest is kept', async () => {
    const [id] = await enqueue(1, false, () => ({
      to: 'ada@example.com',
      link: 'https://x/invite?token=live',
    }));
    const [e] = await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 });
    expect(e?.id).toBe(id);
    // A retry keeps the link: the next attempt still has to send it.
    expect(await markOutboxFailed(w1, id!, 'w1', { error: 'smtp', maxAttempts: 2, retryDelayMs: 0 })).toBe(
      'retry_scheduled',
    );
    expect(await payloadOf(id!)).toEqual({ to: 'ada@example.com', link: 'https://x/invite?token=live' });
    await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 });
    expect(await markOutboxFailed(w1, id!, 'w1', { error: 'smtp', maxAttempts: 2, retryDelayMs: 0 })).toBe(
      'dead_lettered',
    );
    expect(await payloadOf(id!)).toEqual({ to: 'ada@example.com' });
  });

  it('a dead alert email keeps its alert link, so it can be replayed: that link is not a credential', async () => {
    const payload = {
      to: 'ada@example.com',
      alertLink: 'https://admin.example.com/alerts/018f4be0-0000-7000-8000-000000000001',
      settingsLink: 'https://admin.example.com/notifications',
    };
    const [id] = await enqueue(1, false, () => payload);
    await claimOutboxBatch(w1, { workerId: 'w1', batchSize: 10, leaseMs: 30_000 });
    expect(await markOutboxFailed(w1, id!, 'w1', { error: 'smtp', maxAttempts: 1, retryDelayMs: 0 })).toBe(
      'dead_lettered',
    );
    expect(await payloadOf(id!)).toEqual(payload);
  });

  it('the inbox makes a redelivered event a no-op for a consumer', async () => {
    const eventId = randomUUID();
    const first = await w1.$transaction((tx) => recordInboxReceipt(tx, 'notifier', eventId));
    const second = await w1.$transaction((tx) => recordInboxReceipt(tx, 'notifier', eventId));
    const otherConsumer = await w1.$transaction((tx) => recordInboxReceipt(tx, 'webhooks', eventId));
    expect([first, second, otherConsumer]).toEqual([true, false, true]);
  });
});
