import type { AccessGrant } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { iso } from './transaction-read';
import { visibleGrants } from './visibility';

/** Who has access to a transaction's records. Investees see every investor; an investor its own grant. */
export async function readAccessGrants(
  tx: Tx,
  member: Member,
  transactionId: string,
): Promise<AccessGrant[]> {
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
      endKind: 'transaction_closed' | 'access_ended' | null;
      createdAt: Date;
    }[]
  >`
    SELECT g.id::text AS id, g.transaction_id::text AS "transactionId", g.investor_org_id::text AS "investorId",
           o.name AS "investorName", g.agreement_reference AS "agreementReference", g.status,
           g.effective_from AS "effectiveFrom", g.effective_to AS "effectiveTo", g.ended_at AS "endedAt",
           g.end_reason AS "endReason", g.end_kind AS "endKind", g.created_at AS "createdAt"
      FROM transaction_access_grants g
      JOIN organizations o ON o.id = g.investor_org_id
     WHERE g.transaction_id = ${transactionId}::uuid AND ${visibleGrants(member)}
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
    endKind: r.endKind,
    createdAt: r.createdAt.toISOString(),
  }));
}
