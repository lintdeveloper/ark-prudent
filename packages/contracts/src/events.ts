import { z } from 'zod';

/**
 * The envelope every asynchronous event travels in (outbox -> worker -> consumers). Consumers must
 * be idempotent on `id`: delivery is at-least-once.
 */
export const EventEnvelopeSchema = z.object({
  id: z.uuid(),
  type: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'dotted lower_snake event type'),
  schemaVersion: z.number().int().positive(),
  tenantId: z.uuid(),
  occurredAt: z.iso.datetime(),
  correlationId: z.string().min(1).max(128),
  causationId: z.string().max(128).optional(),
  actor: z.object({ kind: z.enum(['user', 'service', 'agent', 'system']), id: z.string() }).optional(),
  payload: z.record(z.string(), z.unknown()),
});

export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;
