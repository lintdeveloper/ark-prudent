import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabaseClient, enqueueOutboxEvent, tenantScope, withTenantTx } from '@ark-prudent/database';
import { startProcess, waitFor } from './processes';

const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const app = createDatabaseClient({ connectionString: process.env.DATABASE_URL!, applicationName: 'e2e-app' });
afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe('prudent-worker (built artefact, real database)', () => {
  it('relays an event the API enqueued, keeps a heartbeat, and shuts down cleanly on SIGTERM', async () => {
    const tenant = randomUUID();
    await owner.$executeRaw`INSERT INTO tenants (id, name) VALUES (${tenant}::uuid, 'e2e-worker')`;
    const eventId = randomUUID();
    await withTenantTx(app, tenantScope(tenant), (tx) =>
      enqueueOutboxEvent(tx, {
        id: eventId,
        type: 'e2e.ping',
        schemaVersion: 1,
        tenantId: tenant,
        occurredAt: new Date().toISOString(),
        correlationId: 'e2e-worker',
        payload: {},
      }),
    );

    const heartbeat = path.join(mkdtempSync(path.join(tmpdir(), 'prudent-worker-')), 'heartbeat');
    const worker = startProcess('apps/prudent-worker/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_URL: process.env.WORKER_DATABASE_URL,
      OUTBOX_POLL_INTERVAL_MS: '200',
      MARKET_DATA_MODE: 'snapshot', // never the network in a test
      WORKER_ID: 'e2e-worker',
      WORKER_HEARTBEAT_FILE: heartbeat,
    });

    try {
      await waitFor(async () => {
        const [row] = await owner.$queryRaw<
          { status: string }[]
        >`SELECT status FROM outbox_events WHERE id = ${eventId}::uuid`;
        return row?.status === 'published';
      }, 'the worker to publish the event');
      // The cycle commits the publication, then writes the heartbeat: wait for the write, which a
      // poll of the row alone can overtake under load.
      await waitFor(() => Promise.resolve(existsSync(heartbeat)), 'the worker to write its heartbeat');
      expect(Date.now() - Date.parse(readFileSync(heartbeat, 'utf8'))).toBeLessThan(5_000);
      expect(worker.output()).toContain('outbox.event.unrouted'); // no consumer registered for e2e.ping
    } finally {
      const code = await worker.stop('SIGTERM');
      expect(code).toBe(0);
      expect(worker.output()).toContain('worker shutdown complete');
    }
  });

  it('refuses to start with an invalid configuration', async () => {
    const worker = startProcess('apps/prudent-worker/dist/main.js', {
      APP_ENV: 'test',
      DATABASE_URL: 'not-a-url',
    });
    expect(await worker.exit).toBe(1);
    expect(worker.output()).toContain('DATABASE_URL');
  });
});
