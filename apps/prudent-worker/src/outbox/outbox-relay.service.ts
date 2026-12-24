import { hostname } from 'node:os';
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import {
  type DatabaseClient,
  claimOutboxBatch,
  markOutboxFailed,
  markOutboxPublished,
  recordInboxReceipt,
  retryDelayMs,
} from '@ark-prudent/database';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config';
import { DATABASE } from '../database';
import { EVENT_CONSUMERS, type EventConsumer } from './event-handlers';
import { writeHeartbeat } from './heartbeat';
import { type OutboxStore, runRelayCycle } from './outbox-relay';

@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly workerId: string;
  private readonly store: OutboxStore;
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private stopping = false;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(EVENT_CONSUMERS) private readonly consumers: readonly EventConsumer[],
    private readonly log: PinoLogger,
  ) {
    this.log.setContext('OutboxRelay');
    this.workerId = config.WORKER_ID ?? `${hostname()}:${process.pid}`;
    this.store = {
      claim: () =>
        claimOutboxBatch(db, {
          workerId: this.workerId,
          batchSize: config.OUTBOX_BATCH_SIZE,
          leaseMs: config.OUTBOX_LEASE_MS,
        }),
      published: (id) => markOutboxPublished(db, id, this.workerId),
      failed: (id, error, attempts) =>
        markOutboxFailed(db, id, this.workerId, {
          error,
          maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
          retryDelayMs: retryDelayMs(attempts),
        }),
      consumeOnce: (consumer, eventId, fn) =>
        db.$transaction(async (tx) => {
          if (!(await recordInboxReceipt(tx, consumer, eventId))) return false;
          await fn(tx);
          return true;
        }),
    };
  }

  onApplicationBootstrap(): void {
    this.log.info(
      { workerId: this.workerId, consumers: this.consumers.map((c) => c.name) },
      'outbox relay started',
    );
    this.schedule(0);
  }

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.cycle().finally(() => {
        this.inFlight = undefined;
        this.schedule(this.config.OUTBOX_POLL_INTERVAL_MS);
      });
    }, delayMs);
  }

  private async cycle(): Promise<void> {
    try {
      const r = await runRelayCycle(this.store, this.consumers, this.log);
      if (r.claimed > 0) this.log.info(r, 'outbox relay cycle');
      await writeHeartbeat(this.config.WORKER_HEARTBEAT_FILE);
    } catch (error) {
      // A failed cycle (e.g. database unreachable) is retried on the next tick; the heartbeat is
      // NOT written, so a worker that can never reach its database eventually reports unhealthy.
      this.log.error({ err: error }, 'outbox relay cycle failed');
    }
  }

  /** Graceful shutdown: stop claiming, let the in-flight batch finish (bounded), then close the pool. */
  async onApplicationShutdown(signal?: string): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    this.log.info({ signal }, 'worker shutting down: draining in-flight batch');
    if (this.inFlight) {
      const grace = new Promise<'timeout'>((resolve) =>
        setTimeout(() => resolve('timeout'), this.config.SHUTDOWN_GRACE_MS).unref(),
      );
      if ((await Promise.race([this.inFlight.then(() => 'done' as const), grace])) === 'timeout') {
        this.log.warn(
          'in-flight batch did not finish within the grace period; its leases will expire and be reclaimed',
        );
      }
    }
    await this.db.$disconnect();
    this.log.info('worker shutdown complete');
  }
}
