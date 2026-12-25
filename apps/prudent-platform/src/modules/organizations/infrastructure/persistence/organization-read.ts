import type { Membership, OrganizationProfile, RegistrationType } from '@ark-prudent/contracts';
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

type ProfileRow = {
  id: string;
  type: OrganizationProfile['type'];
  name: string;
  status: OrganizationProfile['status'];
  tradingName: string | null;
  country: string;
  registrationType: RegistrationType | null;
  registrationNumber: string | null;
  taxId: string | null;
  address: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  commodities: string[];
  verifiedAt: Date | null;
  verifiedById: string | null;
  verifiedByName: string | null;
  verificationReference: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Organization profiles the member may see, Prudent first, then investors, then investees. */
export async function readOrganizations(
  tx: Tx,
  member: Member,
  filter: { id?: string; type?: OrganizationProfile['type']; status?: OrganizationProfile['status'] } = {},
): Promise<OrganizationProfile[]> {
  const byId = filter.id ? Prisma.sql`AND o.id = ${filter.id}::uuid` : Prisma.empty;
  const byType = filter.type ? Prisma.sql`AND o.type = ${filter.type}` : Prisma.empty;
  const byStatus = filter.status ? Prisma.sql`AND o.status = ${filter.status}` : Prisma.empty;
  const rows = await tx.$queryRaw<ProfileRow[]>`
    SELECT o.id::text AS id, o.type, o.name, o.status, o.trading_name AS "tradingName", o.country,
           o.registration_type AS "registrationType", o.registration_number AS "registrationNumber",
           o.tax_id AS "taxId", o.address, o.contact_name AS "contactName", o.contact_email AS "contactEmail",
           o.contact_phone AS "contactPhone", o.commodities::text[] AS commodities, o.verified_at AS "verifiedAt",
           v.id::text AS "verifiedById", v.display_name AS "verifiedByName",
           o.verification_reference AS "verificationReference", o.created_at AS "createdAt", o.updated_at AS "updatedAt"
      FROM organizations o LEFT JOIN users v ON v.id = o.verified_by_user_id
     WHERE ${visibleOrganizations(member)} ${byId} ${byType} ${byStatus}
     ORDER BY CASE o.type WHEN 'prudent' THEN 0 WHEN 'investor' THEN 1 ELSE 2 END, o.name, o.id`;
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    name: r.name,
    status: r.status,
    tradingName: r.tradingName,
    country: r.country,
    registration: r.registrationType ? { type: r.registrationType, number: r.registrationNumber! } : null,
    taxId: r.taxId,
    address: r.address,
    contact: { name: r.contactName, email: r.contactEmail, phone: r.contactPhone },
    commodities: r.commodities,
    verification:
      r.verifiedAt && r.verifiedById
        ? {
            by: { id: r.verifiedById, name: r.verifiedByName! },
            at: r.verifiedAt.toISOString(),
            reference: r.verificationReference!,
          }
        : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function organizationExists(tx: Tx, organizationId: string): Promise<boolean> {
  const org = await tx.$queryRaw<unknown[]>`SELECT 1 FROM organizations WHERE id = ${organizationId}::uuid`;
  return org.length > 0;
}

const MEMBERSHIP_COLUMNS = Prisma.sql`
    SELECT m.id::text AS id, u.id::text AS "userId", u.email, u.display_name AS "displayName", m.role,
           m.status, m.effective_from AS "effectiveFrom", m.effective_to AS "effectiveTo",
           m.status_reason AS "statusReason", m.status_changed_at AS "statusChangedAt"
      FROM organization_memberships m JOIN users u ON u.id = m.user_id`;
type MembershipRowRead = {
  id: string;
  userId: string;
  email: string | null;
  displayName: string;
  role: string;
  status: 'active' | 'suspended' | 'ended';
  effectiveFrom: Date | string;
  effectiveTo: Date | string | null;
  statusReason: string | null;
  statusChangedAt: Date | string | null;
};
const membershipOf = (r: MembershipRowRead): Membership => ({
  ...r,
  effectiveFrom: iso(r.effectiveFrom)!,
  effectiveTo: iso(r.effectiveTo),
  statusChangedAt: iso(r.statusChangedAt),
});

export async function readMemberships(tx: Tx, organizationId: string): Promise<Membership[]> {
  const rows = await tx.$queryRaw<MembershipRowRead[]>`${MEMBERSHIP_COLUMNS}
     WHERE m.organization_id = ${organizationId}::uuid
     ORDER BY u.display_name`;
  return rows.map(membershipOf);
}

export async function readMembership(tx: Tx, id: string): Promise<Membership | null> {
  const [row] = await tx.$queryRaw<MembershipRowRead[]>`${MEMBERSHIP_COLUMNS} WHERE m.id = ${id}::uuid`;
  return row ? membershipOf(row) : null;
}
