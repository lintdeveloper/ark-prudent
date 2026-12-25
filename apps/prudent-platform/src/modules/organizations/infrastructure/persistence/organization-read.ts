import type { Membership, Organization } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../../../transactions/infrastructure/persistence/visibility';
import type { Member } from '../../domain/membership';

/**
 * Organizations a member may see: Prudent sees every organization in the tenant; anyone else sees
 * their own and the counterparties on transactions they can see (an investee sees its investors,
 * an investor the investees it finances), never an unrelated investor or investee.
 */
function visibleOrganizations(member: Member): Prisma.Sql {
  if (member.organization.type === 'prudent') return Prisma.sql`TRUE`;
  return Prisma.sql`(o.id = ${member.organization.id}::uuid OR o.id IN (
      SELECT t.investee_org_id FROM transactions t WHERE ${visibleTransactions(member)}
      UNION SELECT t.investor_org_id FROM transactions t WHERE ${visibleTransactions(member)}))`;
}

export async function readOrganizations(tx: Tx, member: Member, id?: string): Promise<Organization[]> {
  const byId = id ? Prisma.sql`AND o.id = ${id}::uuid` : Prisma.empty;
  const rows = await tx.$queryRaw<(Omit<Organization, 'createdAt'> & { createdAt: Date })[]>`
    SELECT o.id::text AS id, o.type, o.name, o.status, o.created_at AS "createdAt" FROM organizations o
     WHERE ${visibleOrganizations(member)} ${byId}
     ORDER BY CASE o.type WHEN 'prudent' THEN 0 WHEN 'investor' THEN 1 ELSE 2 END, o.name, o.id`;
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

export async function organizationExists(tx: Tx, organizationId: string): Promise<boolean> {
  const org = await tx.$queryRaw<unknown[]>`SELECT 1 FROM organizations WHERE id = ${organizationId}::uuid`;
  return org.length > 0;
}

export async function readMemberships(tx: Tx, organizationId: string): Promise<Membership[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      userId: string;
      email: string | null;
      displayName: string;
      role: string;
      status: 'active' | 'suspended' | 'ended';
      effectiveFrom: Date | string;
      effectiveTo: Date | string | null;
    }[]
  >`
    SELECT m.id::text AS id, u.id::text AS "userId", u.email, u.display_name AS "displayName", m.role,
           m.status, m.effective_from AS "effectiveFrom", m.effective_to AS "effectiveTo"
      FROM organization_memberships m JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = ${organizationId}::uuid
     ORDER BY u.display_name`;
  return rows.map((r) => ({
    ...r,
    effectiveFrom: iso(r.effectiveFrom)!,
    effectiveTo: iso(r.effectiveTo),
  }));
}
