import type { ClaimedOutboxEvent, Tx } from '@ark-prudent/database';
import { type OutboxOutcome, SpanStatusCode, appMetrics, withSpan } from '@ark-prudent/telemetry';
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
 *
 * Traced (ARK-41): a batch span, a span per event with its outcome, and one per consumer, so the
 * consumer's own queries (and its mail) hang under the event that caused them. Each outcome is
 * counted, and a published event's lag from when it occurred is recorded.
 */
export async function runRelayCycle(
  store: OutboxStore,
  consumers: readonly EventConsumer[],
  log: RelayLog,
  now: () => number = Date.now,
): Promise<CycleResult> {
  const result: CycleResult = { claimed: 0, published: 0, retried: 0, deadLettered: 0, leaseLost: 0 };
  const batch = await store.claim();
  result.claimed = batch.length;
  // A poll that found nothing is not traced: one empty trace a second would bury the real ones.
  if (batch.length === 0) return result;

  await withSpan('outbox.relay.batch', { 'ark.batch_size': batch.length }, async () => {
    for (const event of batch) {
      const outcome = await withSpan(
        'outbox.event',
        { 'ark.event_type': event.eventType, 'ark.event_id': event.id, 'ark.attempt': event.attempts },
        async (span) => {
          const outcome = await relayOne(store, consumers, log, event);
          span.setAttribute('ark.outcome', outcome);
          if (outcome === 'retry_scheduled' || outcome === 'dead_lettered')
            span.setStatus({ code: SpanStatusCode.ERROR });
          return outcome;
        },
      );
      const lagSeconds =
        outcome === 'published' ? (now() - Date.parse(event.envelope.occurredAt)) / 1000 : undefined;
      appMetrics.outboxEvent(event.eventType, outcome, lagSeconds);
      if (outcome === 'published') result.published++;
      else if (outcome === 'retry_scheduled') result.retried++;
      else if (outcome === 'dead_lettered') result.deadLettered++;
      else result.leaseLost++;
    }
  });
  return result;
}

async function relayOne(
  store: OutboxStore,
  consumers: readonly EventConsumer[],
  log: RelayLog,
  event: ClaimedOutboxEvent,
): Promise<OutboxOutcome> {
  const targets = consumers.filter((c) => c.eventType === event.eventType);
  if (targets.length === 0) {
    // Pub/sub with zero subscribers delivers to no one. Logged at warn: during development an
    // unrouted type is usually a typo in the emitter or a consumer that was never registered.
    log.warn({ eventId: event.id, eventType: event.eventType }, 'outbox.event.unrouted');
  }
  try {
    for (const consumer of targets) {
      await withSpan('outbox.consume', { 'ark.consumer': consumer.name }, () =>
        store.consumeOnce(consumer.name, event.id, (tx) => consumer.handle(event.envelope, tx)),
      );
    }
    return (await store.published(event.id)) ? 'published' : 'lease_lost';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const outcome = await store.failed(event.id, message, event.attempts);
    if (outcome === 'dead_lettered') {
      log.error(
        { eventId: event.id, eventType: event.eventType, attempts: event.attempts, error: message },
        'outbox.event.dead_lettered',
      );
    } else if (outcome === 'retry_scheduled') {
      log.warn(
        { eventId: event.id, eventType: event.eventType, attempts: event.attempts, error: message },
        'outbox.event.retry_scheduled',
      );
    }
    return outcome;
  }
}
