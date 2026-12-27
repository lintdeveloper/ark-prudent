import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import {
  type DatabaseClient,
  readPriceSeriesStatus,
  recordPriceFetch,
  recordPriceObservations,
} from '@ark-prudent/database';
import { SERIES, fetchSeries, generateSeries, snapshotObservations } from '@ark-prudent/market-data';
import { withSpan } from '@ark-prudent/telemetry';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config';
import { DATABASE } from '../database';
import { type MarketDeps, runMarketCycle } from './market-cycle';

const SHUTDOWN_WAIT_MS = 5_000;

/** Keeps the market price series current (ADR-028). Runs once at start, then on an interval. */
@Injectable()
export class MarketDataService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private running?: Promise<void>;
  private readonly deps: MarketDeps;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(DATABASE) db: DatabaseClient,
    private readonly log: PinoLogger,
  ) {
    this.log.setContext('MarketData');
    this.deps = {
      series: SERIES,
      state: async (code) => {
        const row = (await readPriceSeriesStatus(db)).find((s) => s.code === code);
        return {
          observations: row?.observations ?? 0,
          lastAttemptAt: row?.lastAttemptAt ?? null,
          lastSuccessAt: row?.lastSuccessAt ?? null,
          consecutiveFailures: row?.consecutiveFailures ?? 0,
        };
      },
      record: (code, values, meta) => recordPriceObservations(db, code, values, meta),
      recordFetch: (code, outcome) => recordPriceFetch(db, code, outcome),
      fetch: (series, today, history) =>
        fetchSeries(series, today, { timeoutMs: 10_000, attempts: 3, history }),
      generate: generateSeries,
      snapshot: snapshotObservations,
      now: () => new Date(),
      log: (level, message, fields) => this.log[level](fields, message),
      stopping: () => this.stopping,
    };
  }

  onApplicationBootstrap(): void {
    if (this.config.MARKET_DATA_MODE === 'off') return;
    this.log.info({ mode: this.config.MARKET_DATA_MODE }, 'market data started');
    this.tick();
    this.timer = setInterval(() => this.tick(), this.config.MARKET_POLL_INTERVAL_MS);
  }

  /**
   * Stop starting series, then wait a bounded time for the one in flight. Price writes are
   * append-only and idempotent, so abandoning a fetch loses nothing; waiting for a hanging source
   * would push the process past its shutdown deadline and turn a clean stop into exit 1.
   */
  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (!this.running) return;
    const bound = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), Math.min(SHUTDOWN_WAIT_MS, this.config.SHUTDOWN_GRACE_MS)).unref(),
    );
    if ((await Promise.race([this.running.then(() => 'done' as const), bound])) === 'timeout')
      this.log.warn('market data fetch still in flight at shutdown; abandoned (it is retried next start)');
  }

  /** Never overlaps itself: a slow source cannot stack cycles. */
  private tick(): void {
    if (this.running || this.stopping) return;
    const mode = this.config.MARKET_DATA_MODE;
    this.running = withSpan('market.cycle', { 'ark.mode': mode }, () => runMarketCycle(this.deps, mode), {
      root: true,
    }).finally(() => {
      this.running = undefined;
    });
  }
}
