import type { Tx } from './tenant-scope';

/**
 * Record that `consumer` has processed `eventId`, inside the same transaction as the consumer's
 * effect. Returns false when it was already recorded: the caller must then skip the effect. This is
 * what makes at-least-once delivery safe to consume.
 */
export async function recordInboxReceipt(tx: Tx, consumer: string, eventId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ event_id: string }[]>`
    INSERT INTO inbox_receipts (consumer, event_id) VALUES (${consumer}, ${eventId}::uuid)
    ON CONFLICT (consumer, event_id) DO NOTHING
    RETURNING event_id::text`;
  return rows.length === 1;
}
