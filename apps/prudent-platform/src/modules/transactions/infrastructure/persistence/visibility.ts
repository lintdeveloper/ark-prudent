import { Prisma } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';

/**
 * Which transactions a member may see (assessment section 3D), as a SQL predicate over alias `t`.
 * This is the FIRST line of record-level access; the record_access RLS policy is the second.
 *
 * - Prudent staff: the whole book of their tenant.
 * - An investee: transactions it owns.
 * - An investor: transactions it holds an active, in-window access grant for. Being an investor
 *   in the tenant is not enough; the grant is the contract.
 */
export function visibleTransactions(member: Member): Prisma.Sql {
  // Parenthesised, so a caller appending `AND t.id = ...` can never be re-associated by an OR inside.
  return Prisma.sql`(${transactionPredicate(member)})`;
}

function transactionPredicate(member: Member): Prisma.Sql {
  const org = member.organization.id;
  switch (member.organization.type) {
    case 'prudent':
      return Prisma.sql`TRUE`;
    case 'investee':
      return Prisma.sql`t.investee_org_id = ${org}::uuid`;
    case 'investor':
      return Prisma.sql`EXISTS (
        SELECT 1 FROM transaction_access_grants g
         WHERE g.transaction_id = t.id AND g.investor_org_id = ${org}::uuid AND g.status = 'active'
           AND g.effective_from <= now() AND (g.effective_to IS NULL OR g.effective_to > now()))`;
  }
}

/** Which access grants on a visible transaction a member may see, over alias `g`. */
export function visibleGrants(member: Member): Prisma.Sql {
  return Prisma.sql`(${grantPredicate(member)})`;
}

function grantPredicate(member: Member): Prisma.Sql {
  const org = member.organization.id;
  switch (member.organization.type) {
    case 'prudent':
      return Prisma.sql`TRUE`;
    case 'investee':
      return Prisma.sql`g.investee_org_id = ${org}::uuid`;
    case 'investor':
      return Prisma.sql`g.investor_org_id = ${org}::uuid`;
  }
}
