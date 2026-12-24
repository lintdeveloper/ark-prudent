import { afterAll, describe, expect, it } from 'vitest';
import { app, worker } from './clients';

const appDb = app();
const workerDb = worker();
afterAll(async () => {
  await Promise.all([appDb.$disconnect(), workerDb.$disconnect()]);
});

describe('least-privilege runtime roles', () => {
  it('the API role cannot read the outbox it writes to (only the worker relays it)', async () => {
    await expect(appDb.$queryRaw`SELECT id FROM outbox_events LIMIT 1`).rejects.toThrow(/permission denied/);
  });

  it('the API role cannot delete anything', async () => {
    await expect(appDb.$executeRaw`DELETE FROM idempotency_records`).rejects.toThrow(/permission denied/);
  });

  it('the API role cannot run DDL', async () => {
    await expect(appDb.$executeRaw`CREATE TABLE should_not_exist (id int)`).rejects.toThrow(
      /permission denied/,
    );
  });

  it('the worker role cannot read idempotency records or write the audit trail', async () => {
    await expect(workerDb.$queryRaw`SELECT key FROM idempotency_records LIMIT 1`).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      workerDb.$executeRaw`INSERT INTO audit_events (tenant_id, seq, id, event_type, payload, prev_hash, hash, recorded_at)
                           VALUES (gen_random_uuid(), 1, gen_random_uuid(), 'x', '{}', 'p', 'h', now())`,
    ).rejects.toThrow(/permission denied/);
  });
});
