import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type ChainVerification,
  type EvidenceRecord,
  type TenantScope,
  type Tx,
  appendEvidence,
  readEvidenceChain,
  verifyEvidenceChain,
} from '@ark-prudent/database';
import { TenancyService } from '../tenancy/tenancy.service';

/**
 * Audit evidence: tamper-evident, per-tenant hash chain, written in the caller's transaction.
 * Sealing (signed checkpoints, timestamps, WORM export) and the offline verifier are milestone 4.
 */
@Injectable()
export class EvidenceService {
  constructor(private readonly tenancy: TenancyService) {}

  /** Append inside an existing tenant transaction, so evidence commits with the change it records. */
  record(
    tx: Tx,
    scope: TenantScope,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<EvidenceRecord> {
    return appendEvidence(tx, scope, { id: randomUUID(), eventType, payload });
  }

  verify(scope: TenantScope): Promise<ChainVerification> {
    return this.tenancy.inTenant(scope, async (tx) =>
      verifyEvidenceChain(await readEvidenceChain(tx, scope)),
    );
  }
}
