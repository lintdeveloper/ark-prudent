import { type EventEnvelope, EventEnvelopeSchema } from '@ark-prudent/contracts';
import type { DatabaseClient } from './client';
import type { Tx } from './tenant-scope';

/**
 * Record an event in the SAME transaction as the state change it describes (transactional
 * outbox). If the transaction rolls back, the event never existed; if it commits, the worker will
 * deliver it at least once.
 */
export async function enqueueOutboxEvent(tx: Tx, envelope: EventEnvelope): Promise<void> {
  const e = EventEnvelopeSchema.parse(envelope);
  await tx.$executeRaw`
    INSERT INTO outbox_events (id, tenant_id, event_type, schema_version, envelope)
    VALUES (${e.id}::uuid, ${e.tenantId}::uuid, ${e.type}, ${e.schemaVersion}, ${JSON.stringify(e)}::jsonb)`;
}

export type ClaimedOutboxEvent = {
  id: string;
  tenantId: string;
  eventType: string;
  envelope: EventEnvelope;
  attempts: number;
};

/**
 * Claim up to `batchSize` due events for `workerId` under a lease.
 *
 * `FOR UPDATE SKIP LOCKED` lets several worker replicas claim concurrently without blocking on, or
 * double-claiming, each other's rows. The lease (`locked_until`) is what protects a claim after
 * this statement commits: a worker that dies mid-batch simply lets its lease expire and the events
 * become claimable again.
 */
export async function claimOutboxBatch(
  db: DatabaseClient,
  opts: { workerId: string; batchSize: number; leaseMs: number },
): Promise<ClaimedOutboxEvent[]> {
  const rows = await db.$queryRaw<
    { id: string; tenant_id: string; event_type: string; envelope: EventEnvelope; attempts: number }[]
  >`
    UPDATE outbox_events
       SET locked_by = ${opts.workerId},
           locked_until = now() + (${opts.leaseMs}::int * interval '1 millisecond'),
           attempts = attempts + 1
     WHERE id IN (
       SELECT id FROM outbox_events
        WHERE status = 'pending'
          AND available_at <= now()
          AND (locked_until IS NULL OR locked_until < now())
        ORDER BY available_at, created_at
        LIMIT ${opts.batchSize}
        FOR UPDATE SKIP LOCKED)
    RETURNING id::text, tenant_id::text, event_type, envelope, attempts`;
  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    eventType: r.event_type,
    envelope: r.envelope,
    attempts: r.attempts,
  }));
}

/** Mark delivered. Fenced on the lease holder: a worker whose lease expired cannot overwrite a newer claim. */
export async function markOutboxPublished(
  db: DatabaseClient,
  id: string,
  workerId: string,
): Promise<boolean> {
  const n = await db.$executeRaw`
    UPDATE outbox_events
       SET status = 'published', published_at = now(), locked_by = NULL, locked_until = NULL, last_error = NULL
     WHERE id = ${id}::uuid AND locked_by = ${workerId} AND status = 'pending'`;
  return n === 1;
}

/**
 * Record a failed attempt. Below `maxAttempts` the event is rescheduled after `retryDelayMs`;
 * at the limit it is parked as `dead` for an operator, and never silently dropped.
 *
 * A dead event loses `payload.link`: an email link carries a live credential (an invitation or reset
 * token), and a parked event must not keep one in the database. Recovery is a new link (resend the
 * invitation, request a new reset), never a replay of the old one.
 */
export async function markOutboxFailed(
  db: DatabaseClient,
  id: string,
  workerId: string,
  opts: { error: string; maxAttempts: number; retryDelayMs: number },
): Promise<'retry_scheduled' | 'dead_lettered' | 'lease_lost'> {
  const rows = await db.$queryRaw<{ status: string }[]>`
    UPDATE outbox_events
       SET status = CASE WHEN attempts >= ${opts.maxAttempts} THEN 'dead' ELSE 'pending' END,
           envelope = CASE WHEN attempts >= ${opts.maxAttempts} THEN envelope #- '{payload,link}' ELSE envelope END,
           available_at = now() + (${opts.retryDelayMs}::int * interval '1 millisecond'),
           locked_by = NULL, locked_until = NULL,
           last_error = left(${opts.error}, 1000)
     WHERE id = ${id}::uuid AND locked_by = ${workerId} AND status = 'pending'
    RETURNING status`;
  const status = rows[0]?.status;
  if (!status) return 'lease_lost';
  return status === 'dead' ? 'dead_lettered' : 'retry_scheduled';
}

/** Exponential back-off with full jitter, capped. `attempt` is 1-based. */
export function retryDelayMs(
  attempt: number,
  baseMs = 1_000,
  capMs = 5 * 60_000,
  random = Math.random,
): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(random() * ceiling);
}
