import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { type AuditRecord, type TenantScope, type Tx, appendAuditEvent } from '@ark-prudent/database';

/** Anything that buffers domain events: every aggregate root. */
export type EventSource = { pullDomainEvents(): { getEventName(): string; payload: unknown }[] };

/**
 * Audit trail: tamper-evident, per-tenant hash chain, written in the caller's transaction.
 * Sealed by the worker (ADR-039) and exported for offline verification (ADR-042).
 */
@Injectable()
export class AuditTrailService {
  /** Append inside an existing tenant transaction, so the audit entry commits with the change it records. */
  record(
    tx: Tx,
    scope: TenantScope,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<AuditRecord> {
    return appendAuditEvent(tx, scope, { id: randomUUID(), eventType, payload });
  }

  /**
   * Record every event an aggregate raised as one audit entry each, in the caller's transaction
   * (ADR-025: domain events are the audit entries). Pulling clears the aggregate's buffer.
   */
  async recordEvents(tx: Tx, scope: TenantScope, aggregate: EventSource): Promise<void> {
    for (const event of aggregate.pullDomainEvents())
      await this.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
  }
}
