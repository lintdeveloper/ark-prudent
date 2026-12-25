import { Injectable } from '@nestjs/common';
import type { OrganizationType } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { Money } from '../../../../domain/value-objects/money.vo';
import type { Member } from '../../../organizations/domain/membership';
import {
  type AmendmentContext,
  type ClosureContext,
  type Party,
  Repayment,
  Transaction,
  type TransactionSnapshot,
} from '../../domain/model';
import type { ITransactionRepository } from '../../domain/repositories';
import type { TransactionId } from '../../domain/value-objects';
import { visibleTransactions } from './visibility';

/** The Transaction aggregate over PostgreSQL. The only place its rows become the aggregate and back. */
@Injectable()
export class PrismaTransactionRepository implements ITransactionRepository {
  async findParties(ids: string[], tx: Tx): Promise<Map<string, Party>> {
    const rows = await tx.$queryRaw<{ id: string; type: OrganizationType; status: string }[]>`
      SELECT id::text, type, status FROM organizations WHERE id = ANY(${ids}::uuid[]) FOR SHARE`;
    return new Map(rows.map((r) => [r.id, r]));
  }

  async createInTransaction(transaction: Transaction, tx: Tx): Promise<boolean> {
    const s = transaction.toSnapshot();
    const grant = transaction.initialAccessGrant;
    if (!grant) throw new Error('createInTransaction needs a transaction that was just opened');
    const inserted = await tx.$queryRaw<unknown[]>`
      INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity, unit, currency,
        capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo,
        start_date, maturity_date, deviation_threshold_bps, created_by_user_id)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.reference}, ${s.investeeOrgId}::uuid,
        ${s.investorOrgId}::uuid, ${s.commodity}, ${s.unit}, ${s.currency},
        ${BigInt(s.capitalDeployed)}, ${s.expectedVolume}::numeric, ${BigInt(s.procurementPrice)},
        ${BigInt(s.projectedSalePrice)}, ${s.startDate}::date, ${s.maturityDate}::date,
        ${s.deviationThresholdBps}, ${s.createdByUserId}::uuid)
      ON CONFLICT (tenant_id, reference) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) return false;
    // Effective NOW, not at startDate: a transaction recorded ahead of its start is still visible to
    // its investor, so there is no window in which it exists and the investor cannot see it.
    await tx.$executeRaw`
      INSERT INTO transaction_access_grants (id, tenant_id, transaction_id, investor_org_id, investee_org_id,
        agreement_reference, effective_from, created_by_user_id)
      VALUES (${grant.id.value}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid, ${grant.investorOrgId}::uuid,
        ${grant.investeeOrgId}::uuid, ${grant.agreementReference}, now(), ${s.createdByUserId}::uuid)`;
    return true;
  }

  async findVisibleForUpdate(member: Member, id: TransactionId, tx: Tx): Promise<Transaction | null> {
    const [row] = await tx.$queryRaw<TransactionSnapshot[]>`
      SELECT t.id::text AS id, t.tenant_id::text AS "tenantId", t.reference,
             t.investee_org_id::text AS "investeeOrgId", t.investor_org_id::text AS "investorOrgId",
             t.commodity, t.unit, t.currency, t.capital_deployed_kobo::text AS "capitalDeployed",
             t.expected_volume::text AS "expectedVolume", t.procurement_price_kobo::text AS "procurementPrice",
             t.projected_sale_price_kobo::text AS "projectedSalePrice",
             to_char(t.start_date, 'YYYY-MM-DD') AS "startDate", to_char(t.maturity_date, 'YYYY-MM-DD') AS "maturityDate",
             t.deviation_threshold_bps AS "deviationThresholdBps", t.status,
             t.created_by_user_id::text AS "createdByUserId", t.created_at AS "createdAt", t.updated_at AS "updatedAt"
        FROM transactions t
       WHERE t.id = ${id.value}::uuid AND ${visibleTransactions(member)}
         FOR UPDATE`;
    if (!row) return null;
    const ledger = await tx.$queryRaw<
      {
        id: string;
        reference: string;
        amount: string;
        receivedOn: string;
        recordedByUserId: string;
        recordedAt: Date;
        reversesId: string | null;
        reason: string | null;
      }[]
    >`
      SELECT id::text, reference, abs(amount_kobo)::text AS amount, to_char(received_on, 'YYYY-MM-DD') AS "receivedOn",
             recorded_by_user_id::text AS "recordedByUserId", recorded_at AS "recordedAt",
             reverses_repayment_id::text AS "reversesId", reversal_reason AS reason
        FROM principal_repayments WHERE transaction_id = ${id.value}::uuid ORDER BY recorded_at, id`;
    return Transaction.fromPersistence(
      row,
      ledger.map((r) =>
        Repayment.fromPersistence({
          ...r,
          amount: Money.fromDigits(r.amount, row.currency),
          reverses: r.reversesId === null ? null : { repaymentId: r.reversesId, reason: r.reason! },
        }),
      ),
    );
  }

  async saveInTransaction(transaction: Transaction, tx: Tx): Promise<void> {
    const s = transaction.toSnapshot();
    for (const r of transaction.newRepayments()) {
      await tx.$executeRaw`
        INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference,
                                          recorded_by_user_id, reverses_repayment_id, reversal_reason)
        VALUES (${r.id.value}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid,
                ${r.isReversal ? -r.amount.amount : r.amount.amount}, ${r.receivedOn}::date,
                ${r.reference}, ${r.recordedByUserId}::uuid, ${r.reverses?.repaymentId ?? null}::uuid,
                ${r.reverses?.reason ?? null})`;
    }
    const amendment = transaction.pendingAmendment;
    if (amendment) {
      // The sequence is decided under the transaction row's lock, so it is gapless; the trigger
      // `prudent_guard_transaction_amendment` checks it again, and the deferred
      // `transactions_change_recorded` refuses the new terms at commit without this row.
      await tx.$executeRaw`
        INSERT INTO transaction_amendments (id, tenant_id, transaction_id, sequence, kind, reason,
          amendment_reference, effective_date, changes, made_by_user_id)
        VALUES (${amendment.id.value}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid,
          (SELECT COALESCE(MAX(sequence), 0) + 1 FROM transaction_amendments WHERE transaction_id = ${s.id}::uuid),
          ${amendment.kind}, ${amendment.reason}, ${amendment.amendmentReference}, ${amendment.effectiveDate}::date,
          ${JSON.stringify(amendment.changes)}::jsonb, ${amendment.byUserId}::uuid)`;
      await tx.$executeRaw`
        UPDATE transactions
           SET commodity = ${s.commodity}, unit = ${s.unit}, capital_deployed_kobo = ${s.capitalDeployed}::bigint,
               expected_volume = ${s.expectedVolume}::numeric, procurement_price_kobo = ${s.procurementPrice}::bigint,
               projected_sale_price_kobo = ${s.projectedSalePrice}::bigint, start_date = ${s.startDate}::date,
               maturity_date = ${s.maturityDate}::date, deviation_threshold_bps = ${s.deviationThresholdBps},
               updated_at = now()
         WHERE id = ${s.id}::uuid`;
    }
    const closure = transaction.pendingClosure;
    if (closure) {
      // The transaction first, then its grant: the grant guard refuses an ending BY the closure
      // unless the transaction is already closed, and the deferred `transactions_closure_ends_access`
      // refuses the closure at commit unless the grant ended with it. Both rows are under the
      // transaction row's lock, taken when the aggregate was loaded.
      await tx.$executeRaw`
        UPDATE transactions
           SET status = 'closed', closed_at = now(), closed_by_user_id = ${closure.byUserId}::uuid,
               closure_reason = ${closure.reason}, updated_at = now()
         WHERE id = ${s.id}::uuid`;
      if (closure.grantId)
        await tx.$executeRaw`
          UPDATE transaction_access_grants
             SET status = 'ended', end_kind = 'transaction_closed', ended_at = now(),
                 ended_by_user_id = ${closure.byUserId}::uuid, end_reason = ${closure.reason}
           WHERE id = ${closure.grantId}::uuid AND status = 'active'`;
    }
  }

  async findClosureContext(id: TransactionId, tx: Tx): Promise<ClosureContext> {
    const [row] = await tx.$queryRaw<
      { openMilestones: number; unfinishedReports: number; openRecommendations: number }[]
    >`
      SELECT (SELECT count(*) FROM milestones
               WHERE transaction_id = ${id.value}::uuid AND status = 'open' AND kind = 'activity')::int
               AS "openMilestones",
             (SELECT count(*) FROM monitoring_reports
               WHERE transaction_id = ${id.value}::uuid AND status IN ('draft', 'submitted'))::int AS "unfinishedReports",
             (SELECT count(*) FROM recommendations WHERE transaction_id = ${id.value}::uuid AND status = 'open')::int
               AS "openRecommendations"`;
    const [grant] = await tx.$queryRaw<{ id: string; investorOrgId: string }[]>`
      SELECT id::text, investor_org_id::text AS "investorOrgId" FROM transaction_access_grants
       WHERE transaction_id = ${id.value}::uuid AND status = 'active' FOR UPDATE`;
    return { ...row!, activeGrant: grant ?? null };
  }

  async findAmendmentContext(id: TransactionId, tx: Tx): Promise<AmendmentContext> {
    const [facts] = await tx.$queryRaw<
      { hasReport: boolean; latestReportPeriodEnd: string | null; accessEnded: boolean }[]
    >`
      SELECT EXISTS (SELECT 1 FROM monitoring_reports WHERE transaction_id = ${id.value}::uuid) AS "hasReport",
             (SELECT to_char(MAX(period_end), 'YYYY-MM-DD') FROM monitoring_reports
               WHERE transaction_id = ${id.value}::uuid) AS "latestReportPeriodEnd",
             EXISTS (SELECT 1 FROM transaction_access_grants
                      WHERE transaction_id = ${id.value}::uuid AND status = 'ended') AS "accessEnded"`;
    // FOR SHARE: an archive of either party running alongside waits for this change, and this change
    // waits for the archive and then sees it.
    const archived = await tx.$queryRaw<{ name: string; status: string }[]>`
      SELECT o.name, o.status FROM organizations o JOIN transactions t ON o.id IN (t.investee_org_id, t.investor_org_id)
       WHERE t.id = ${id.value}::uuid
         FOR SHARE OF o`;
    const milestones = await tx.$queryRaw<{ title: string; dueDate: string; targetAmount: string | null }[]>`
      SELECT title, to_char(due_date, 'YYYY-MM-DD') AS "dueDate", target_amount_kobo::text AS "targetAmount"
        FROM milestones WHERE transaction_id = ${id.value}::uuid AND status = 'open'`;
    return {
      hasReport: facts!.hasReport,
      latestReportPeriodEnd: facts!.latestReportPeriodEnd,
      investorAccessEnded: facts!.accessEnded,
      archivedParty: archived.find((o) => o.status === 'archived')?.name ?? null,
      openMilestones: milestones.map((m) => ({
        ...m,
        targetAmount: m.targetAmount === null ? null : BigInt(m.targetAmount),
      })),
    };
  }
}
