import type { EventEnvelope } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';

/**
 * A consumer of one event type. `handle` runs inside a transaction that also records the inbox
 * receipt, so the effect and "processed" commit together: redelivery of the same event id is a
 * no-op for this consumer.
 */
export type EventConsumer = {
  /** Stable name; it keys the inbox. Renaming a consumer makes it re-process history. */
  name: string;
  eventType: string;
  handle(event: EventEnvelope, tx: Tx): Promise<void>;
};

export const EVENT_CONSUMERS = Symbol('EVENT_CONSUMERS');
