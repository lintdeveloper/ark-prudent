import type {
  Invitation as InvitationView,
  InvitationStatus,
  OrganizationType,
} from '@ark-prudent/contracts';
import { type DatabaseClient, Prisma, type Tx } from '@ark-prudent/database';

/** Invitations in their wire shape, newest first. A pending invitation past its expiry reads as expired. */
export async function readInvitations(
  tx: Tx,
  filter: { id?: string; status?: InvitationStatus },
): Promise<InvitationView[]> {
  const byId = filter.id ? Prisma.sql`AND i.id = ${filter.id}::uuid` : Prisma.empty;
  const byStatus =
    filter.status === 'expired'
      ? Prisma.sql`AND i.status = 'pending' AND i.expires_at <= now()`
      : filter.status === 'pending'
        ? Prisma.sql`AND i.status = 'pending' AND i.expires_at > now()`
        : filter.status
          ? Prisma.sql`AND i.status = ${filter.status}`
          : Prisma.empty;
  const rows = await tx.$queryRaw<
    {
      id: string;
      email: string;
      display_name: string;
      org_id: string;
      org_name: string;
      org_type: OrganizationType;
      role: string;
      status: InvitationStatus;
      expires_at: Date;
      inviter_id: string;
      inviter_name: string;
      accepted_at: Date | null;
      revoked_at: Date | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    SELECT i.id::text, i.email, i.display_name, o.id::text AS org_id, o.name AS org_name, o.type AS org_type,
           i.role, CASE WHEN i.status = 'pending' AND i.expires_at <= now() THEN 'expired' ELSE i.status END AS status,
           i.expires_at, u.id::text AS inviter_id, u.display_name AS inviter_name,
           i.accepted_at, i.revoked_at, i.created_at, i.updated_at
      FROM invitations i
      JOIN organizations o ON o.id = i.organization_id
      JOIN users u ON u.id = i.invited_by_user_id
     WHERE TRUE ${byId} ${byStatus}
     ORDER BY i.created_at DESC, i.id DESC`;
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    organization: { id: r.org_id, name: r.org_name, type: r.org_type },
    role: r.role,
    status: r.status,
    expiresAt: r.expires_at.toISOString(),
    invitedBy: { id: r.inviter_id, displayName: r.inviter_name },
    acceptedAt: r.accepted_at?.toISOString() ?? null,
    revokedAt: r.revoked_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  }));
}

/** One invitation written in this transaction, read back in its wire shape. */
export async function invitationView(tx: Tx, id: string): Promise<InvitationView> {
  const [v] = await readInvitations(tx, { id });
  if (!v) throw new Error(`invitation ${id} vanished inside its own transaction`);
  return v;
}

export type InvitingOrganization = { id: string; type: OrganizationType; name: string; status: string };

export async function findOrganization(tx: Tx, id: string): Promise<InvitingOrganization | undefined> {
  const [org] = await tx.$queryRaw<InvitingOrganization[]>`
    SELECT id::text, type, name, status FROM organizations WHERE id = ${id}::uuid`;
  return org;
}

/**
 * Whether this email is already a person in THIS workspace (a login or a user) or has a pending
 * invitation. Only this tenant is consulted: a login in another tenant is never revealed here.
 */
export async function existingPerson(tx: Tx, email: string): Promise<'member' | 'pending' | null> {
  // The login check is a SECURITY DEFINER function returning one boolean for THIS tenant: this
  // role cannot read the authentication tables (ADR-036).
  const rows = await tx.$queryRaw<{ pending: boolean }[]>`
    SELECT false AS pending WHERE prudent_login_exists_in_tenant(${email})
    UNION ALL SELECT false FROM users WHERE email = ${email}
    UNION ALL SELECT true FROM invitations WHERE email = ${email} AND status = 'pending'`;
  if (rows.some((r) => !r.pending)) return 'member';
  return rows.length > 0 ? 'pending' : null;
}

export type InvitationPreviewRow = {
  tenant_id: string;
  email: string;
  display_name: string;
  organization_name: string;
  organization_type: OrganizationType;
  role: string;
  expires_at: Date;
};

/**
 * The invitation a token opens, if it is still usable. Before sign-in there is no tenant, so this
 * goes through the SECURITY DEFINER function, which answers only for a pending, unexpired token.
 */
export async function previewByTokenHash(
  db: DatabaseClient,
  tokenHash: string,
): Promise<InvitationPreviewRow | undefined> {
  const [row] = await db.$queryRaw<InvitationPreviewRow[]>`
    SELECT * FROM prudent_invitation_preview(${tokenHash})`;
  return row;
}
