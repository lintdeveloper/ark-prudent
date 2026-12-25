import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import {
  type DatabaseClient,
  readPriceSeriesStatus,
  recordPriceFetch,
  recordPriceObservations,
} from '@ark-prudent/database';
import { SERIES, fetchSeries, generateSeries, snapshotObservations } from '@ark-prudent/market-data';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config';
import { DATABASE } from '../database';
import { type MarketDeps, runMarketCycle } from './market-cycle';

/** Keeps the market price series current (ADR-028). Runs once at start, then on an interval. */
@Injectable()
export class MarketDataService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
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
          consecutiveFailures: row?.consecutiveFailures ?? 0,
        };
      },
      record: (code, values, meta) => recordPriceObservations(db, code, values, meta),
      recordFetch: (code, outcome) => recordPriceFetch(db, code, outcome),
      fetch: (series, today) => fetchSeries(series, today, { timeoutMs: 10_000, attempts: 3 }),
      generate: generateSeries,
      snapshot: snapshotObservations,
      now: () => new Date(),
      log: (level, message, fields) => this.log[level](fields, message),
    };
  }

  onApplicationBootstrap(): void {
    if (this.config.MARKET_DATA_MODE === 'off') return;
    this.log.info({ mode: this.config.MARKET_DATA_MODE }, 'market data started');
    this.tick();
    this.timer = setInterval(() => this.tick(), this.config.MARKET_POLL_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Never overlaps itself: a slow source cannot stack cycles. */
  private tick(): void {
    if (this.running) return;
    this.running = runMarketCycle(this.deps, this.config.MARKET_DATA_MODE).finally(() => {
      this.running = undefined;
    });
  }
}
