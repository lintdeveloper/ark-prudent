import { afterAll, describe, expect, it } from 'vitest';
import { Prisma, type Tx, recordPriceObservationsTx } from '@ark-prudent/database';
import { SERIES } from '@ark-prudent/market-data';
import { owner } from './clients';

/**
 * Price reference data (ADR-028) is global and append-only, so a test cannot clean up after itself.
 * Every test therefore runs in ONE owner transaction that is always rolled back, switching to the
 * real roles with SET LOCAL ROLE. Each expected refusal sits behind a savepoint so the transaction
 * survives it.
 */
const db = owner();
afterAll(() => db.$disconnect());

class Rollback extends Error {}
async function rolledBack(body: (tx: Tx) => Promise<void>): Promise<void> {
  await expect(
    db.$transaction(async (tx) => {
      await body(tx);
      throw new Rollback();
    }),
  ).rejects.toBeInstanceOf(Rollback);
}
const as = (tx: Tx, role: 'prudent_app' | 'prudent_worker' | 'prudent_owner') =>
  role === 'prudent_owner'
    ? tx.$executeRawUnsafe('RESET ROLE')
    : tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
let savepoints = 0;
async function refused(tx: Tx, statement: Prisma.Sql, message: RegExp): Promise<void> {
  const sp = `sp_${++savepoints}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  await expect(tx.$executeRaw(statement)).rejects.toThrow(message);
  await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
}
async function addSeries(tx: Tx, code: string, origin: 'market' | 'simulated', description = 'test series') {
  await tx.$executeRaw`
    INSERT INTO price_series (code, kind, commodity, description, source, source_name, source_url, licence_note,
                              origin, currency, unit, cadence, stale_after_days, priority, basis, basis_note)
    VALUES (${code}, 'commodity', 'Test', ${description}, 'test', 'Test', 'https://example.test', 'none',
            ${origin}, 'NGN', 'tonne', 'daily', 2, 1, 'direct', 'n')`;
}
const insertObs = (code: string, from: string, period = '2026-12-01', revision = 1) => Prisma.sql`
  INSERT INTO price_observations (id, series_code, period, value, revision, retrieved_at, retrieved_from)
  VALUES (gen_random_uuid(), ${code}, ${period}::date, 100, ${revision}, now(), ${from})`;
const values = async (tx: Tx, code: string) =>
  tx.$queryRaw<{ period: string; value: string; revision: number; from: string }[]>`
    SELECT to_char(period, 'YYYY-MM-DD') AS period, value::text AS value, revision, retrieved_from AS from
      FROM price_observations WHERE series_code = ${code} ORDER BY period, revision`;

describe('the price catalogue in the database', () => {
  it('matches @ark-prudent/market-data, row for row', async () => {
    const rows = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT code, kind, commodity, description, source, source_name, source_url, licence_note, origin, currency,
             unit, cadence, stale_after_days, priority, basis, basis_note
        FROM price_series ORDER BY code`;
    const fromCode = [...SERIES]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((s) => ({
        code: s.code,
        kind: s.kind,
        commodity: s.commodity,
        description: s.description,
        source: s.source,
        source_name: s.sourceName,
        source_url: s.sourceUrl,
        licence_note: s.licenceNote,
        origin: s.origin,
        currency: s.currency,
        unit: s.unit,
        cadence: s.cadence,
        stale_after_days: s.staleAfterDays,
        priority: s.priority,
        basis: s.basis,
        basis_note: s.basisNote,
      }));
    expect(rows).toEqual(fromCode);
  });

  it('refuses a series with no origin, and a simulated series that does not say so', () =>
    rolledBack(async (tx) => {
      await refused(
        tx,
        Prisma.sql`INSERT INTO price_series (code, kind, commodity, description, source, source_name, source_url,
                     licence_note, currency, unit, cadence, stale_after_days, priority, basis, basis_note)
                   VALUES ('it-no-origin', 'commodity', 'T', 'd', 's', 'S', 'https://x', 'l', 'NGN', 't', 'daily', 2, 1,
                     'direct', 'n')`,
        /origin/,
      );
      await refused(
        tx,
        Prisma.sql`INSERT INTO price_series (code, kind, commodity, description, source, source_name, source_url,
                     licence_note, origin, currency, unit, cadence, stale_after_days, priority, basis, basis_note)
                   VALUES ('it-quiet-sim', 'commodity', 'T', 'a realistic price', 's', 'S', 'https://x', 'l',
                     'simulated', 'NGN', 't', 'daily', 2, 1, 'direct', 'n')`,
        /price_series_simulated_says_so/,
      );
    }));
});

describe('observations', () => {
  it('a simulated series takes only generated values, and a market series never takes one', () =>
    rolledBack(async (tx) => {
      await addSeries(tx, 'it-market', 'market');
      await addSeries(tx, 'it-sim', 'simulated', 'SIMULATED test');
      await as(tx, 'prudent_worker');
      await refused(tx, insertObs('it-market', 'generated'), /a market series cannot take a generated value/);
      await refused(tx, insertObs('it-sim', 'live'), /a simulated series cannot take a live value/);
      await refused(tx, insertObs('it-sim', 'snapshot'), /a simulated series cannot take a snapshot value/);
      await tx.$executeRaw(insertObs('it-market', 'snapshot'));
      await tx.$executeRaw(insertObs('it-sim', 'generated'));
      expect((await values(tx, 'it-market')).map((v) => v.from)).toEqual(['snapshot']);
    }));

  it('are append-only, for every role including the owner', () =>
    rolledBack(async (tx) => {
      await addSeries(tx, 'it-append', 'market');
      await tx.$executeRaw(insertObs('it-append', 'live'));
      await refused(
        tx,
        Prisma.sql`UPDATE price_observations SET value = 1 WHERE series_code = 'it-append'`,
        /append-only|refuse|not permitted|cannot/i,
      );
      await refused(
        tx,
        Prisma.sql`DELETE FROM price_observations WHERE series_code = 'it-append'`,
        /append-only|refuse|not permitted|cannot/i,
      );
    }));

  it('the API reads but writes nothing; the worker writes observations and its fetch status only', () =>
    rolledBack(async (tx) => {
      await addSeries(tx, 'it-grants', 'market');
      await as(tx, 'prudent_app');
      expect(
        (await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM price_series`)[0]!.n,
      ).toBeGreaterThan(0);
      await refused(tx, insertObs('it-grants', 'live'), /permission denied/);
      await refused(
        tx,
        Prisma.sql`UPDATE price_series SET last_error = 'x' WHERE code = 'it-grants'`,
        /permission denied/,
      );
      await as(tx, 'prudent_owner');
      await as(tx, 'prudent_worker');
      await tx.$executeRaw`UPDATE price_series SET last_error = 'HTTP 503', consecutive_failures = 1 WHERE code = 'it-grants'`;
      await refused(
        tx,
        Prisma.sql`UPDATE price_series SET origin = 'simulated' WHERE code = 'it-grants'`,
        /permission denied/,
      );
      await refused(
        tx,
        Prisma.sql`UPDATE price_series SET source_url = 'https://evil' WHERE code = 'it-grants'`,
        /permission denied/,
      );
      await refused(tx, Prisma.sql`INSERT INTO price_series (code) VALUES ('it-new')`, /permission denied/);
    }));

  it('a changed value is a new revision; an unchanged one writes nothing; history survives', () =>
    rolledBack(async (tx) => {
      await addSeries(tx, 'it-rev', 'market');
      await as(tx, 'prudent_worker');
      const meta = { retrievedAt: new Date('2026-12-25T08:00:00Z'), retrievedFrom: 'live' as const };
      expect(
        await recordPriceObservationsTx(
          tx,
          'it-rev',
          [
            { period: '2026-11-01', value: '445.171479' },
            { period: '2026-12-01', value: '450' },
          ],
          meta,
        ),
      ).toEqual({ inserted: 2, revised: 0 });
      // The same values again, one written with different trailing zeros: nothing changes.
      expect(
        await recordPriceObservationsTx(
          tx,
          'it-rev',
          [
            { period: '2026-11-01', value: '445.1714790' },
            { period: '2026-12-01', value: '450.000000' },
          ],
          meta,
        ),
      ).toEqual({ inserted: 0, revised: 0 });
      // The source revises November and adds January.
      expect(
        await recordPriceObservationsTx(
          tx,
          'it-rev',
          [
            { period: '2026-11-01', value: '446.5' },
            { period: '2027-01-01', value: '455' },
          ],
          meta,
        ),
      ).toEqual({ inserted: 1, revised: 1 });
      expect(await values(tx, 'it-rev')).toEqual([
        { period: '2026-11-01', value: '445.171479', revision: 1, from: 'live' },
        { period: '2026-11-01', value: '446.500000', revision: 2, from: 'live' },
        { period: '2026-12-01', value: '450.000000', revision: 1, from: 'live' },
        { period: '2027-01-01', value: '455.000000', revision: 1, from: 'live' },
      ]);
      // A revision back to an earlier value is still a change against the LATEST revision.
      expect(
        await recordPriceObservationsTx(tx, 'it-rev', [{ period: '2026-11-01', value: '445.171479' }], meta),
      ).toEqual({ inserted: 0, revised: 1 });
    }));
});
