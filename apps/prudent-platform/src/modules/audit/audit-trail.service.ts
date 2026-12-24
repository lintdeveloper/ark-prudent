import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type ChainVerification,
  type AuditRecord,
  type TenantScope,
  type Tx,
  appendAuditEvent,
  readAuditTrail,
  verifyAuditTrail,
} from '@ark-prudent/database';
import { TenancyService } from '../tenancy/tenancy.service';

/**
 * Audit trail: tamper-evident, per-tenant hash chain, written in the caller's transaction.
 * Sealing (signed checkpoints) and an auditor export are not built.
 */
@Injectable()
export class AuditTrailService {
  constructor(private readonly tenancy: TenancyService) {}

  /** Append inside an existing tenant transaction, so the audit entry commits with the change it records. */
  record(
    tx: Tx,
    scope: TenantScope,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<AuditRecord> {
    return appendAuditEvent(tx, scope, { id: randomUUID(), eventType, payload });
  }

  verify(scope: TenantScope): Promise<ChainVerification> {
    return this.tenancy.inTenant(scope, async (tx) => verifyAuditTrail(await readAuditTrail(tx, scope)));
  }
}
