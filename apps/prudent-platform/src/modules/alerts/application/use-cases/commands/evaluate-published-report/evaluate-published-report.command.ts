import type { TenantScope, Tx } from '@ark-prudent/database';

/**
 * Evaluate the shortfall rule for a report that has just been published. Issued by the
 * publish-report use case INSIDE its database transaction, so a published report and its alert
 * can never disagree (ADR-027) — which is why the command carries the transaction.
 */
export class EvaluatePublishedReportCommand {
  constructor(
    public readonly tx: Tx,
    public readonly scope: TenantScope,
    public readonly reportId: string,
  ) {}
}
