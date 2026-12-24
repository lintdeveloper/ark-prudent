import type { ClaimedOutboxEvent, Tx } from '@ark-prudent/database';
import type { EventConsumer } from './event-handlers';

/** The persistence operations the relay needs; the database package implements them. */
export type OutboxStore = {
  claim(): Promise<ClaimedOutboxEvent[]>;
  published(id: string): Promise<boolean>;
  failed(
    id: string,
    error: string,
    attempts: number,
  ): Promise<'retry_scheduled' | 'dead_lettered' | 'lease_lost'>;
  /** Run `fn` in a transaction; resolves true if the receipt was new and `fn` ran. */
  consumeOnce(consumer: string, eventId: string, fn: (tx: Tx) => Promise<void>): Promise<boolean>;
};

export type RelayLog = {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
};

export type CycleResult = {
  claimed: number;
  published: number;
  retried: number;
  deadLettered: number;
  leaseLost: number;
};

/**
 * One relay cycle: claim a batch, fan each event out to its consumers (each idempotent via the
 * inbox), then mark it published or failed. Delivery is AT-LEAST-ONCE: a crash between a
 * consumer's commit and `published` redelivers, and the inbox makes the redelivery a no-op.
 * Consumers that already succeeded are not re-run when a sibling consumer fails and the event retries.
 */
export async function runRelayCycle(
  store: OutboxStore,
  consumers: readonly EventConsumer[],
  log: RelayLog,
): Promise<CycleResult> {
  const result: CycleResult = { claimed: 0, published: 0, retried: 0, deadLettered: 0, leaseLost: 0 };
  const batch = await store.claim();
  result.claimed = batch.length;

  for (const event of batch) {
    const targets = consumers.filter((c) => c.eventType === event.eventType);
    if (targets.length === 0) {
      // Pub/sub with zero subscribers delivers to no one. Logged at warn: during development an
      // unrouted type is usually a typo in the emitter or a consumer that was never registered.
      log.warn({ eventId: event.id, eventType: event.eventType }, 'outbox.event.unrouted');
    }
    try {
      for (const consumer of targets) {
        await store.consumeOnce(consumer.name, event.id, (tx) => consumer.handle(event.envelope, tx));
      }
      if (await store.published(event.id)) result.published++;
      else result.leaseLost++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = await store.failed(event.id, message, event.attempts);
      if (outcome === 'dead_lettered') {
        result.deadLettered++;
        log.error(
          { eventId: event.id, eventType: event.eventType, attempts: event.attempts, error: message },
          'outbox.event.dead_lettered',
        );
      } else if (outcome === 'retry_scheduled') {
        result.retried++;
        log.warn(
          { eventId: event.id, eventType: event.eventType, attempts: event.attempts, error: message },
          'outbox.event.retry_scheduled',
        );
      } else {
        result.leaseLost++;
      }
    }
  }
  return result;
}
