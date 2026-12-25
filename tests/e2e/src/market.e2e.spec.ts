import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MarketExposureSchema,
  MarketSeriesSchema,
  SeriesObservationSchema,
  TransactionMarketSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleOrgId,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { divRound, toMicros } from '@ark-prudent/market-data';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, fieldCodes, runPasswordHash } from './session';

/**
 * Market prices (ADR-028), end to end: the worker's snapshot loader fills the reference data, the
 * built API values each sample transaction against it. Expected prices are RECOMPUTED here from the
 * observations the API itself serves, so the test holds whatever a later live fetch has added.
 */
const PORT = 3201;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T1 = randomUUID();
let api: Started;
let evidenceDir: string;
const client = apiClient(API);
const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T1, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const tx = (ref: string) => sampleTransactionId(T1, ref);
const market = async (key: SampleUserKey, ref: string) => {
  const res = await call(key, `/v1/transactions/${tx(ref)}/market`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return TransactionMarketSchema.parse(res.body);
};
const observations = async (code: string, query = '') => {
  const res = await call('prudent-analyst', `/v1/market/series/${code}/observations${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.items.map((o) => SeriesObservationSchema.parse(o));
};
const exposure = async (key: SampleUserKey) => {
  const res = await call(key, '/v1/market/exposure');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return MarketExposureSchema.parse(res.body);
};
/** Naira micros per dollar: the mean of the CBN daily rates within [from, to], half away from zero. */
const cbnAverage = async (from: string, to: string) => {
  const rows = await observations('cbn-usd-ngn', `?from=${from}&to=${to}`);
  expect(rows.length).toBeGreaterThan(5);
  return {
    micros: divRound(
      rows.reduce((a, r) => a + toMicros(r.value), 0n),
      BigInt(rows.length),
    ),
    rows,
  };
};
/** USD value × naira micros per dollar, rounded once to kobo. */
const koboOf = (usd: string, rateMicros: bigint) => divRound(toMicros(usd) * rateMicros * 100n, 10n ** 12n);
const monthEnd = (period: string) => {
  const d = new Date(`${period}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

beforeAll(async () => {
  // The worker's own loader: recorded real responses into empty series, simulated ones generated.
  execFileSync(process.execPath, ['apps/prudent-worker/dist/market/load-snapshots.js'], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH, DATABASE_URL: process.env.WORKER_DATABASE_URL },
    stdio: 'pipe',
  });
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-market-${T1.slice(0, 8)}`, { passwordHash });
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-market-'));
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-market-secret-0123456789abcdefghijklmnopqrs',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    EVIDENCE_DIR: evidenceDir,
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
  const { rm } = await import('node:fs/promises');
  await rm(evidenceDir, { recursive: true, force: true });
});

describe('the price catalogue', () => {
  it('lists every series with its source, unit, cadence, origin, latest value and freshness — for every role', async () => {
    for (const key of ['prudent-admin', 'investor-b', 'alpha-user'] as const) {
      const res = await call(key, '/v1/market/series');
      expect(res.status).toBe(200);
      const series = res.items.map((s) => MarketSeriesSchema.parse(s));
      expect(series.map((s) => s.code).sort()).toEqual([
        'cbn-usd-ngn',
        'imf-lithium',
        'imf-soybeans',
        'oer-usd-ngn',
        'sim-sesame-ng',
      ]);
      for (const s of series) {
        expect(s.latest, s.code).not.toBeNull();
        expect(s.source.url).toMatch(/^https:\/\//);
        expect(s.latest!.freshness.staleAfterDays).toBeGreaterThan(0);
      }
      const soy = series.find((s) => s.code === 'imf-soybeans')!;
      expect(soy).toMatchObject({ origin: 'market', currency: 'USD', unit: 'tonne', cadence: 'monthly' });
      const sesame = series.find((s) => s.code === 'sim-sesame-ng')!;
      expect(sesame).toMatchObject({
        origin: 'simulated',
        currency: 'NGN',
        latest: { retrievedFrom: 'generated' },
      });
      expect(sesame.description).toMatch(/^SIMULATED/);
    }
  });

  it('serves the observations of one series, filtered by period, and refuses what it does not know', async () => {
    const nov = await observations('cbn-usd-ngn', '?from=2026-11-01&to=2026-11-30');
    expect(nov.length).toBeGreaterThan(15);
    expect(nov.every((o) => o.period >= '2026-11-01' && o.period <= '2026-11-30')).toBe(true);
    expect(nov.map((o) => o.period)).toEqual([...nov.map((o) => o.period)].sort());
    expect((await call('investor-a', '/v1/market/series/no-such-series/observations')).status).toBe(404);
    const bad = await call('investor-a', '/v1/market/series/cbn-usd-ngn/observations?from=yesterday');
    expect(bad.status).toBe(400);
    expect(fieldCodes(bad)).toEqual([['from', 'invalid_format']]);
  });
});

describe('a market-priced transaction: Horizon soybeans, IMF USD/t × the CBN rate', () => {
  it('prices the commodity before any report, but values nothing until a verified volume is published', async () => {
    const m = await market('investor-a', 'TX-HORIZON-SOYBEANS');
    const latest = (await observations('imf-soybeans')).at(-1)!;
    const { micros: rate } = await cbnAverage(latest.period, monthEnd(latest.period));
    const perUnit = koboOf(latest.value, rate);
    expect(m.price).toMatchObject({
      perUnit: perUnit.toString(),
      origin: 'market',
      derivation: null,
      observation: { period: latest.period, revision: latest.revision },
      conversion: {
        sourceValue: latest.value,
        sourceCurrency: 'USD',
        rateMethod: 'period_average',
        rateSeriesCode: 'cbn-usd-ngn',
        rateStale: false,
      },
    });
    expect(BigInt(m.price!.conversion!.rate.replace('.', ''))).toBe(rate);
    expect(m).toMatchObject({
      unavailable: null,
      procurementPrice: '50000000',
      marginPerUnit: (perUnit - 50_000_000n).toString(),
      verifiedVolume: null,
      markToMarket: null,
      coverRatioBps: null,
    });
    expect(m.history.at(-1)).toEqual({ period: latest.period, perUnit: perUnit.toString() });
    expect((await exposure('investor-a')).notValued.map((n) => n.reference)).toContain('TX-HORIZON-SOYBEANS');
  });

  it('values the verified stock once a report is published, and scales the sensitivity from it', async () => {
    const draft = await post('prudent-analyst', `/v1/transactions/${tx('TX-HORIZON-SOYBEANS')}/reports`, {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-20',
      visitDates: ['2026-12-18'],
      siteLocation: 'Bodija warehouse, Ibadan',
      summary: 'Counted 90 t against 100 t expected.',
      verifiedVolume: '90',
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const id = draft.body.id as string;
    expect((await post('prudent-analyst', `/v1/reports/${id}/submit`)).status).toBe(200);
    expect((await post('prudent-verifier', `/v1/reports/${id}/publish`, { issuesFound: true })).status).toBe(
      200,
    );

    const m = await market('horizon-user', 'TX-HORIZON-SOYBEANS');
    const perUnit = BigInt(m.price!.perUnit);
    const mtm = perUnit * 90n;
    expect(m).toMatchObject({
      verifiedVolume: '90.000',
      markToMarket: mtm.toString(),
      outstandingPrincipal: '5000000000',
    });
    expect(m.coverRatioBps).toBe(Number(divRound(mtm * 10_000n, 5_000_000_000n)));
    expect(m.sensitivity.map((r) => [r.fallBps, r.loss])).toEqual(
      [1000, 2000, 3000].map((f) => [
        f,
        (mtm - divRound(perUnit * BigInt(10_000 - f), 10_000n) * 90n).toString(),
      ]),
    );

    const e = await exposure('investor-a');
    expect(e.notValued.map((n) => n.reference)).not.toContain('TX-HORIZON-SOYBEANS');
    expect(e.commodities.find((c) => c.commodity === 'Soybeans')).toMatchObject({
      transactions: 1,
      verifiedVolume: '90.000',
      markToMarket: mtm.toString(),
      origins: ['market'],
    });
  });
});

describe('a derived price: Meridian lithium ore, indexed to the battery-grade benchmark', () => {
  it('moves the deal price by the benchmark change since the start, and says so', async () => {
    const m = await market('investor-b', 'TX-MERIDIAN-LITHIUM');
    const obs = await observations('imf-lithium');
    const start = obs.filter((o) => o.period <= '2026-09-01').at(-1)!;
    const latest = obs.at(-1)!;
    const naira = async (o: (typeof obs)[number]) =>
      koboOf(o.value, (await cbnAverage(o.period, monthEnd(o.period))).micros);
    const [startKobo, latestKobo] = [await naira(start), await naira(latest)];
    expect(m.price).toMatchObject({
      origin: 'derived',
      derivation: {
        method: 'benchmark_index',
        benchmarkStart: { period: '2026-09-01', perUnit: startKobo.toString() },
        benchmarkLatest: { period: latest.period, perUnit: latestKobo.toString() },
      },
    });
    // ₦3m × latest ÷ start, from the benchmarks' naira micros (not their rounded kobo).
    const expected = Number(m.price!.perUnit) / 300_000_000;
    expect(expected).toBeCloseTo(Number(latestKobo) / Number(startKobo), 5);
    expect(m.price!.basisNote).toMatch(/^Derived: .*moves by the benchmark/);
  });
});

describe('a simulated price: Alpha sesame', () => {
  it('is labelled simulated at every level, with no conversion and no derivation', async () => {
    const m = await market('alpha-user', 'TX-ALPHA-SESAME');
    expect(m.price).toMatchObject({
      origin: 'simulated',
      conversion: null,
      derivation: null,
      observation: { retrievedFrom: 'generated' },
    });
    expect(m.price!.source.description).toMatch(/^SIMULATED/);
  });
});

describe('who can value what', () => {
  it('values only the transactions an actor can see', async () => {
    expect((await call('investor-a', `/v1/transactions/${tx('TX-MERIDIAN-LITHIUM')}/market`)).status).toBe(
      404,
    );
    expect((await call('alpha-user', `/v1/transactions/${tx('TX-HORIZON-SOYBEANS')}/market`)).status).toBe(
      404,
    );
    const b = await exposure('investor-b');
    const refs = [...b.notValued.map((n) => n.reference), ...b.commodities.map((c) => c.commodity)];
    expect(refs).not.toContain('TX-HORIZON-SOYBEANS');
    expect(refs).not.toContain('Soybeans');
    const admin = await exposure('prudent-admin');
    expect(admin.totals.includesSimulated).toBe(false); // nothing simulated is valued until Alpha publishes
  });

  it('says why a commodity with no series has no price, instead of showing zero', async () => {
    const created = await post('prudent-admin', '/v1/transactions', {
      reference: 'TX-ALPHA-MAIZE',
      investeeOrganizationId: sampleOrgId(T1, 'alpha'),
      investorOrganizationId: sampleOrgId(T1, 'investor-a'),
      commodity: 'Maize',
      capitalDeployed: '1000000000',
      expectedVolume: '20',
      procurementPrice: '50000000',
      projectedSalePrice: '60000000',
      startDate: '2026-12-01',
      maturityDate: '2027-05-31',
      deviationThresholdBps: 1000,
      agreementReference: 'IA-ALPHA-2026-002',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const res = await call('investor-a', `/v1/transactions/${created.body.id as string}/market`);
    const m = TransactionMarketSchema.parse(res.body);
    expect(m).toMatchObject({
      price: null,
      unavailable: { reason: 'no_series' },
      marginPerUnit: null,
      markToMarket: null,
      sensitivity: [],
    });
  });
});
