import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ beginIdempotency: vi.fn(), completeIdempotency: vi.fn() }));
vi.mock('@ark-prudent/database', () => db);

import { idempotent, runWithIdempotency, type PendingIdempotency } from './idempotency';

const tx = {} as never;
const scope = { tenantId: 't' } as never;
const pending = (): PendingIdempotency => ({
  key: 'k',
  requestHash: 'h',
  status: 201,
  claimed: false,
  replayed: false,
});

beforeEach(() => {
  db.beginIdempotency.mockReset();
  db.completeIdempotency.mockReset().mockResolvedValue(undefined);
});

describe('idempotent', () => {
  it('without a key, only runs the work', async () => {
    expect(await idempotent(tx, scope, async () => 'done')).toBe('done');
    expect(db.beginIdempotency).not.toHaveBeenCalled();
  });

  it('claims the key, runs the work once, and stores its result with the route status', async () => {
    db.beginIdempotency.mockResolvedValue({ kind: 'started' });
    const p = pending();
    const work = vi.fn(async () => ({ id: 'x', at: new Date('2026-12-26T00:00:00Z') }));
    const out = await runWithIdempotency(p, () => idempotent(tx, scope, work));
    expect(work).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ id: 'x', at: new Date('2026-12-26T00:00:00Z') });
    expect(db.completeIdempotency).toHaveBeenCalledWith(tx, scope, {
      key: 'k',
      responseStatus: 201,
      // As the response serialises it.
      responseBody: { id: 'x', at: '2026-12-26T00:00:00.000Z' },
    });
    expect(p).toMatchObject({ claimed: true, replayed: false });
  });

  it('replays a stored result without running the work, and marks the response a replay', async () => {
    db.beginIdempotency.mockResolvedValue({ kind: 'replay', responseStatus: 201, responseBody: { id: 'x' } });
    const p = pending();
    const work = vi.fn();
    expect(await runWithIdempotency(p, () => idempotent(tx, scope, work))).toEqual({ id: 'x' });
    expect(work).not.toHaveBeenCalled();
    expect(db.completeIdempotency).not.toHaveBeenCalled();
    expect(p.replayed).toBe(true);
  });

  it('refuses a key reused for another request, and one still being processed', async () => {
    db.beginIdempotency.mockResolvedValueOnce({ kind: 'conflict' });
    await expect(runWithIdempotency(pending(), () => idempotent(tx, scope, vi.fn()))).rejects.toMatchObject({
      code: 'idempotency_key_reused',
    });
    db.beginIdempotency.mockResolvedValueOnce({ kind: 'in_progress' });
    await expect(runWithIdempotency(pending(), () => idempotent(tx, scope, vi.fn()))).rejects.toMatchObject({
      code: 'idempotency_in_progress',
    });
  });

  it('does not record a failed request, so its transaction rolls the claim back', async () => {
    db.beginIdempotency.mockResolvedValue({ kind: 'started' });
    await expect(
      runWithIdempotency(pending(), () =>
        idempotent(tx, scope, () => Promise.reject(new Error('repayment_exceeds_outstanding'))),
      ),
    ).rejects.toThrow('repayment_exceeds_outstanding');
    expect(db.completeIdempotency).not.toHaveBeenCalled();
  });

  it('claims once per request: a second transaction in the same request just runs', async () => {
    db.beginIdempotency.mockResolvedValue({ kind: 'started' });
    const p = pending();
    await runWithIdempotency(p, async () => {
      await idempotent(tx, scope, async () => 1);
      await idempotent(tx, scope, async () => 2);
    });
    expect(db.beginIdempotency).toHaveBeenCalledTimes(1);
  });
});
