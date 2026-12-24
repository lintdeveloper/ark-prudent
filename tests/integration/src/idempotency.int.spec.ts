import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginIdempotency, completeIdempotency, tenantScope, withTenantTx } from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

const ownerDb = owner();
const appDb = app();
let scope: ReturnType<typeof tenantScope>;

beforeAll(async () => {
  scope = tenantScope(await newTenant(ownerDb, 'idem'));
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

const begin = (key: string, requestHash: string, leaseMs = 30_000) =>
  withTenantTx(appDb, scope, (tx) => beginIdempotency(tx, scope, { key, requestHash, leaseMs }));

describe('idempotency', () => {
  it('replays the stored response for the same key and request, instead of a second effect', async () => {
    let effects = 0;
    const run = () =>
      withTenantTx(appDb, scope, async (tx) => {
        const r = await beginIdempotency(tx, scope, {
          key: 'payout-inv-0001',
          requestHash: 'sha256:a',
          leaseMs: 30_000,
        });
        if (r.kind !== 'started') return r;
        effects++;
        await completeIdempotency(tx, scope, {
          key: 'payout-inv-0001',
          responseStatus: 201,
          responseBody: { id: 'p1' },
        });
        return r;
      });
    expect(await run()).toEqual({ kind: 'started' });
    expect(await run()).toEqual({ kind: 'replay', responseStatus: 201, responseBody: { id: 'p1' } });
    expect(effects).toBe(1);
  });

  it('refuses the same key for a different request', async () => {
    expect(await begin('payout-inv-0001', 'sha256:DIFFERENT')).toEqual({ kind: 'conflict' });
  });

  it('reports in_progress while a holder has the key, and lets a newcomer take over after the lease expires', async () => {
    expect(await begin('slow-call-0001', 'sha256:s', 1_000)).toEqual({ kind: 'started' }); // committed, never completed
    expect(await begin('slow-call-0001', 'sha256:s')).toEqual({ kind: 'in_progress' });
    await new Promise((r) => setTimeout(r, 1_100));
    expect(await begin('slow-call-0001', 'sha256:s')).toEqual({ kind: 'started' });
  });

  it('concurrent first requests with one key produce exactly one effect', async () => {
    let effects = 0;
    const attempt = () =>
      withTenantTx(appDb, scope, async (tx) => {
        const r = await beginIdempotency(tx, scope, {
          key: 'race-key-0001',
          requestHash: 'sha256:r',
          leaseMs: 30_000,
        });
        if (r.kind === 'started') {
          effects++;
          await completeIdempotency(tx, scope, {
            key: 'race-key-0001',
            responseStatus: 200,
            responseBody: null,
          });
        }
        return r.kind;
      });
    const kinds = await Promise.all(Array.from({ length: 8 }, attempt));
    expect(effects).toBe(1);
    expect(kinds.filter((k) => k === 'started')).toHaveLength(1);
    expect(kinds.every((k) => k === 'started' || k === 'replay')).toBe(true);
  });
});
