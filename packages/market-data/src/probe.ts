/**
 * `pnpm --filter @ark-prudent/market-data probe`: hit every LIVE source once and print what came
 * back. A manual check, never run in CI (tests use the recorded snapshots).
 */
import { SERIES } from './catalogue';
import { fetchSeries } from './adapters';

async function main(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  let failed = 0;
  for (const s of SERIES.filter((x) => x.origin === 'market')) {
    try {
      const obs = await fetchSeries(s, today, { attempts: 2 });
      const last = obs[obs.length - 1]!;
      console.log(
        `ok    ${s.code.padEnd(14)} ${obs.length} obs, latest ${last.period} = ${last.value} ${s.currency}/${s.unit}`,
      );
    } catch (e) {
      failed++;
      console.log(`FAIL  ${s.code.padEnd(14)} ${(e as Error).message}`);
    }
  }
  process.exitCode = failed ? 1 : 0;
}
void main();
