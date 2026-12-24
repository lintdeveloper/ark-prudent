import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { type AccessGrant, type CreateTransactionRequest, type Transaction } from '@ark-prudent/contracts';
import { ApiException } from '../../infrastructure/api-exception';
import { AuditTrailService } from '../audit/audit-trail.service';
import { PRUDENT_OPERATORS, type Member } from '../organizations/membership';
import { MembershipService } from '../organizations/membership.service';
import { iso, readTransactions, toTransactionWire } from './transaction-read';
import { visibleGrants } from './visibility';

export const notFound = () => new ApiException('not_found', { message: 'Transaction not found.' });

/** Writes need a Prudent operator acting for Prudent. The route guard checks the role too. */
export function assertPrudentOperator(member: Member): void {
  if (member.organization.type !== 'prudent' || !PRUDENT_OPERATORS.includes(member.role))
    throw new ApiException('forbidden', { message: 'Only Prudent operators can do this.' });
}

@Injectable()
export class TransactionsService {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
  ) {}

  list(actor: ActorContext): Promise<Transaction[]> {
    return this.membership.asMember(actor, async (tx, { member }) =>
      (await readTransactions(tx, member)).map(toTransactionWire),
    );
  }

  /** A transaction the caller may not see is reported as NOT FOUND, so its existence does not leak. */
  get(actor: ActorContext, id: string): Promise<Transaction> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const [view] = await readTransactions(tx, member, id);
      if (!view) throw notFound();
      return toTransactionWire(view);
    });
  }

  create(actor: ActorContext, input: CreateTransactionRequest): Promise<Transaction> {
    if (input.maturityDate < input.startDate)
      throw new ApiException('validation_failed', {
        message: '1 field needs attention.',
        fields: [
          {
            field: 'maturityDate',
            code: 'invalid_value',
            message: 'The maturity date is before the start date.',
          },
        ],
      });
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      assertPrudentOperator(member);
      const parties = await tx.$queryRaw<{ id: string; type: string; status: string }[]>`
        SELECT id::text, type, status FROM organizations
         WHERE id IN (${input.investeeOrganizationId}::uuid, ${input.investorOrganizationId}::uuid)`;
      const party = (id: string, type: string) =>
        parties.find((p) => p.id === id && p.type === type && p.status === 'active');
      if (!party(input.investeeOrganizationId, 'investee'))
        throw new ApiException('invalid_party', {
          message: 'That organization is not an active investee.',
          fields: [
            { field: 'investeeOrganizationId', code: 'invalid_value', message: 'Not an active investee.' },
          ],
        });
      if (!party(input.investorOrganizationId, 'investor'))
        throw new ApiException('invalid_party', {
          message: 'That organization is not an active investor.',
          fields: [
            { field: 'investorOrganizationId', code: 'invalid_value', message: 'Not an active investor.' },
          ],
        });
      const id = randomUUID();
      const grantId = randomUUID();
      // ON CONFLICT on the unique (tenant, reference) key rather than a check before the insert, so two
      // concurrent creates with one reference give one 201 and one 409, never a 500.
      const inserted = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity, unit, currency,
          capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo,
          start_date, maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (${id}::uuid, ${scope.tenantId}::uuid, ${input.reference}, ${input.investeeOrganizationId}::uuid,
          ${input.investorOrganizationId}::uuid, ${input.commodity}, ${input.unit}, ${input.currency},
          ${BigInt(input.capitalDeployed)}, ${input.expectedVolume}::numeric, ${BigInt(input.procurementPrice)},
          ${BigInt(input.projectedSalePrice)}, ${input.startDate}::date, ${input.maturityDate}::date,
          ${input.deviationThresholdBps}, ${member.userId}::uuid)
        ON CONFLICT (tenant_id, reference) DO NOTHING
        RETURNING id::text AS id`;
      if (inserted.length === 0)
        throw new ApiException('reference_taken', {
          message: `A transaction with reference ${input.reference} already exists.`,
          fields: [{ field: 'reference', code: 'invalid_value', message: 'This reference is already used.' }],
        });
      // The financing investor's contractual access is created WITH the transaction and starts NOW,
      // not at startDate: a transaction recorded ahead of its start date is still visible to its
      // investor. There is no window in which it exists and the investor cannot see it.
      await tx.$executeRaw`
        INSERT INTO transaction_access_grants (id, tenant_id, transaction_id, investor_org_id, investee_org_id,
          agreement_reference, effective_from, created_by_user_id)
        VALUES (${grantId}::uuid, ${scope.tenantId}::uuid, ${id}::uuid, ${input.investorOrganizationId}::uuid,
          ${input.investeeOrganizationId}::uuid, ${input.agreementReference}, now(),
          ${member.userId}::uuid)`;
      await this.audit.record(tx, scope, 'transaction.created', {
        transactionId: id,
        reference: input.reference,
        investeeOrganizationId: input.investeeOrganizationId,
        investorOrganizationId: input.investorOrganizationId,
        capitalDeployed: input.capitalDeployed,
        accessGrantId: grantId,
        agreementReference: input.agreementReference,
        byUserId: member.userId,
      });
      const [view] = await readTransactions(tx, member, id);
      return toTransactionWire(view!);
    });
  }

  /** Who has access to a transaction's records. Investees see every investor; an investor sees its own grant. */
  accessGrants(actor: ActorContext, id: string): Promise<AccessGrant[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, id)).length === 0) throw notFound();
      const rows = await tx.$queryRaw<
        {
          id: string;
          transactionId: string;
          investorId: string;
          investorName: string;
          agreementReference: string;
          status: 'active' | 'ended';
          effectiveFrom: Date | string;
          effectiveTo: Date | string | null;
          endedAt: Date | string | null;
          endReason: string | null;
          createdAt: Date;
        }[]
      >`
        SELECT g.id::text AS id, g.transaction_id::text AS "transactionId", g.investor_org_id::text AS "investorId",
               o.name AS "investorName", g.agreement_reference AS "agreementReference", g.status,
               g.effective_from AS "effectiveFrom", g.effective_to AS "effectiveTo", g.ended_at AS "endedAt",
               g.end_reason AS "endReason", g.created_at AS "createdAt"
          FROM transaction_access_grants g
          JOIN organizations o ON o.id = g.investor_org_id
         WHERE g.transaction_id = ${id}::uuid AND ${visibleGrants(member)}
         ORDER BY g.effective_from, g.id`;
      return rows.map((r) => ({
        id: r.id,
        transactionId: r.transactionId,
        investor: { id: r.investorId, name: r.investorName },
        agreementReference: r.agreementReference,
        status: r.status,
        effectiveFrom: iso(r.effectiveFrom)!,
        effectiveTo: iso(r.effectiveTo),
        endedAt: iso(r.endedAt),
        endReason: r.endReason,
        createdAt: r.createdAt.toISOString(),
      }));
    });
  }
}
