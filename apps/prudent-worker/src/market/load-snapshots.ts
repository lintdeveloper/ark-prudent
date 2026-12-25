/**
 * One market cycle in SNAPSHOT mode, then exit: loads the recorded real responses into empty
 * series and generates the simulated ones. Never touches the network. Used to seed a fresh
 * deployment and by the end-to-end tests.
 *   DATABASE_URL=<worker role> node dist/market/load-snapshots.js
 */
import {
  createDatabaseClient,
  readPriceSeriesStatus,
  recordPriceFetch,
  recordPriceObservations,
} from '@ark-prudent/database';
import { SERIES, fetchSeries, generateSeries, snapshotObservations } from '@ark-prudent/market-data';
import { runMarketCycle } from './market-cycle';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const db = createDatabaseClient({ connectionString: url, applicationName: 'prudent-market-snapshots' });
  try {
    await runMarketCycle(
      {
        series: SERIES,
        state: async (code) => {
          const row = (await readPriceSeriesStatus(db)).find((s) => s.code === code);
          return {
            observations: row?.observations ?? 0,
            lastAttemptAt: null,
            lastSuccessAt: null,
            consecutiveFailures: 0,
          };
        },
        record: (code, values, meta) => recordPriceObservations(db, code, values, meta),
        recordFetch: (code, outcome) => recordPriceFetch(db, code, outcome),
        fetch: (series, today, history) => fetchSeries(series, today, { history }),
        generate: generateSeries,
        snapshot: snapshotObservations,
        now: () => new Date(),
        log: (level, message, fields) => console.log(JSON.stringify({ level, message, ...fields })),
      },
      'snapshot',
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
