import { describe, expect, it } from 'vitest';
import { Prisma } from '@ark-prudent/database';
import { ApiException } from './api-exception';
import { Keyset, encode } from './keyset';

const order = new Keyset(
  [
    { sql: Prisma.sql`x.at`, kind: 'timestamptz' },
    { sql: Prisma.sql`x.id`, kind: 'uuid' },
  ],
  'desc',
);
const ID = '018f4be0-0000-7000-8000-000000000001';
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return [e.code, e.details.fields?.[0]?.field];
    throw e;
  }
  return 'accepted';
};

describe('Keyset', () => {
  it('seeks after the cursor with the values bound as parameters, never interpolated', () => {
    const sql = order.after({ perPage: 2, cursor: encode(['2026-12-24 10:00:00.123456+00', ID]) });
    expect(sql.sql).toBe('(x.at, x.id) < (?::timestamptz, ?::uuid)');
    expect(sql.values).toEqual(['2026-12-24 10:00:00.123456+00', ID]);
    expect(order.after({ perPage: 2 }).sql).toBe('TRUE');
    // PostgreSQL's own text form of a timestamptz, and the ISO form, both accepted.
    for (const at of ['2026-12-24 10:00:00+00', '2024-02-29 23:59:59.999999+05:30', '2026-12-24T10:00:00Z'])
      expect(
        code(() => order.after({ perPage: 1, cursor: encode([at, ID]) })),
        at,
      ).toBe('accepted');
  });

  it('refuses a cursor that would not cast, so a forged one is a 400 and never a database error', () => {
    for (const bad of [
      'not-json',
      encode(['2026-12-24 10:00:00+00']),
      encode(['2026-12-24 10:00:00+00', 'nope']),
      encode(['24/12/2026', ID]),
      encode(['2026-02-30 10:00:00+00', ID]),
      encode(['2026-12-24 24:00:00+00', ID]),
      encode(['2026-12-24 10:00:00+99', ID]),
      Buffer.from('{"a":1}').toString('base64url'),
      Buffer.from('[1, 2]').toString('base64url'),
    ])
      expect(
        code(() => order.after({ perPage: 2, cursor: bad })),
        bad,
      ).toEqual(['validation_failed', 'cursor']);
  });

  it('keeps perPage rows and points the cursor at the last one only when a further row exists', () => {
    const rows = [1, 2, 3].map((n) => ({ pageKey: [`t${n}`, `id${n}`] }));
    expect(order.cut(rows, { perPage: 2 })).toEqual({
      kept: rows.slice(0, 2),
      nextCursor: encode(['t2', 'id2']),
    });
    expect(order.cut(rows, { perPage: 3 })).toEqual({ kept: rows, nextCursor: null });
    expect(order.cut([], { perPage: 3 })).toEqual({ kept: [], nextCursor: null });
  });
});
