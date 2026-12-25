import { Injectable } from '@nestjs/common';
import { Prisma, type Tx } from '@ark-prudent/database';
import { Organization, type OrganizationSnapshot } from '../../domain/model';
import type {
  IOrganizationRepository,
  OrganizationWriteResult,
  SimilarOrganization,
} from '../../domain/repositories';
import type { OrganizationId } from '../../domain/value-objects';

/** Similar enough to ask "is this the same company?" (pg_trgm similarity of the bare names). */
const SIMILARITY_THRESHOLD = 0.6;
/**
 * A name without what does not tell companies apart: case, punctuation and legal or generic
 * suffixes ("Alpha Commodities Ltd" and "ALPHA COMMODITIES LIMITED" are one name).
 */
const bareName = (
  value: Prisma.Sql,
) => Prisma.sql`btrim(regexp_replace(regexp_replace(regexp_replace(lower(${value}),
  '[^a-z0-9 ]', ' ', 'g'),
  '\\m(ltd|limited|plc|nigeria|nig|ng|ventures|enterprises?|company|co|inc|llc|holdings|group|global|international|intl|and|the)\\M', ' ', 'g'),
  '\\s+', ' ', 'g'))`;

@Injectable()
export class PrismaOrganizationRepository implements IOrganizationRepository {
  async findByIdForUpdate(id: OrganizationId, tx: Tx): Promise<Organization | null> {
    const [row] = await tx.$queryRaw<OrganizationSnapshot[]>`
      SELECT id::text AS id, tenant_id::text AS "tenantId", type, name, trading_name AS "tradingName", country,
             registration_type AS "registrationType", registration_number AS "registrationNumber", tax_id AS "taxId",
             address, contact_name AS "contactName", contact_email AS "contactEmail", contact_phone AS "contactPhone",
             commodities::text[] AS commodities, status, verified_at AS "verifiedAt",
             verified_by_user_id::text AS "verifiedByUserId", verification_reference AS "verificationReference",
             created_by_user_id::text AS "createdByUserId", created_at AS "createdAt", updated_at AS "updatedAt"
        FROM organizations WHERE id = ${id.value}::uuid FOR UPDATE`;
    return row ? Organization.fromPersistence(row) : null;
  }

  async createInTransaction(org: Organization, tx: Tx): Promise<OrganizationWriteResult> {
    const s = org.toSnapshot();
    const inserted = await tx.$executeRaw`
      INSERT INTO organizations (id, tenant_id, type, name, trading_name, country, registration_type,
        registration_number, tax_id, address, contact_name, contact_email, contact_phone, commodities, status,
        created_by_user_id, created_at, updated_at)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.type}, ${s.name}, ${s.tradingName}, ${s.country},
        ${s.registrationType}, ${s.registrationNumber}, ${s.taxId}, ${s.address}, ${s.contactName}, ${s.contactEmail},
        ${s.contactPhone}, ${s.commodities}::varchar[], ${s.status}, ${s.createdByUserId}::uuid, ${s.createdAt},
        ${s.updatedAt})
      ON CONFLICT DO NOTHING`;
    return inserted === 1 ? 'ok' : this.conflict(s, tx);
  }

  async saveInTransaction(org: Organization, tx: Tx): Promise<OrganizationWriteResult> {
    const s = org.toSnapshot();
    const clash = await this.conflict(s, tx);
    if (clash !== 'ok') return clash;
    // The check above cannot see a concurrent edit claiming the same key; the unique index decides,
    // and its refusal becomes the same answer rather than a 500.
    try {
      await tx.$executeRaw`
        UPDATE organizations
           SET name = ${s.name}, trading_name = ${s.tradingName}, country = ${s.country}, registration_type = ${s.registrationType},
               registration_number = ${s.registrationNumber}, tax_id = ${s.taxId}, address = ${s.address},
               contact_name = ${s.contactName}, contact_email = ${s.contactEmail}, contact_phone = ${s.contactPhone},
               commodities = ${s.commodities}::varchar[], status = ${s.status}, verified_at = ${s.verifiedAt},
               verified_by_user_id = ${s.verifiedByUserId}::uuid, verification_reference = ${s.verificationReference},
               updated_at = ${s.updatedAt}
         WHERE id = ${s.id}::uuid`;
    } catch (e) {
      const clash = uniqueViolation(e);
      if (clash) return clash;
      throw e;
    }
    return 'ok';
  }

  async owesPrincipal(id: OrganizationId, tx: Tx): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ owes: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM transactions t
         WHERE (t.investee_org_id = ${id.value}::uuid OR t.investor_org_id = ${id.value}::uuid)
           AND t.capital_deployed_kobo > (SELECT COALESCE(SUM(r.amount_kobo), 0)
                                            FROM principal_repayments r WHERE r.transaction_id = t.id)) AS owes`;
    return row!.owes;
  }

  async findSimilarNames(name: string, tx: Tx): Promise<SimilarOrganization[]> {
    const rows = await tx.$queryRaw<{ id: string; name: string; similarity: number }[]>`
      SELECT o.id::text AS id, o.name, similarity(${bareName(Prisma.sql`o.name`)}, ${bareName(Prisma.sql`${name}`)})::float8 AS similarity
        FROM organizations o
       WHERE o.type <> 'prudent'
         AND similarity(${bareName(Prisma.sql`o.name`)}, ${bareName(Prisma.sql`${name}`)}) >= ${SIMILARITY_THRESHOLD}
       ORDER BY similarity DESC, o.name LIMIT 5`;
    return rows.map((r) => ({ ...r, similarity: Math.round(r.similarity * 100) / 100 }));
  }

  /** Which unique key another organization already holds, if any. */
  private async conflict(s: OrganizationSnapshot, tx: Tx): Promise<OrganizationWriteResult> {
    const [row] = await tx.$queryRaw<{ registration: boolean; name: boolean }[]>`
      SELECT
        EXISTS (SELECT 1 FROM organizations WHERE id <> ${s.id}::uuid AND tenant_id = ${s.tenantId}::uuid
                   AND country = ${s.country} AND registration_type = ${s.registrationType}
                   AND registration_number = ${s.registrationNumber}) AS registration,
        EXISTS (SELECT 1 FROM organizations WHERE id <> ${s.id}::uuid AND tenant_id = ${s.tenantId}::uuid
                   AND name = ${s.name}) AS name`;
    if (row!.registration) return 'registration_taken';
    if (row!.name) return 'name_taken';
    return 'ok';
  }
}

/**
 * Which organization key a unique violation hit, if that is what `error` is. Prisma 7 with the pg
 * adapter reports a raw query's failure as P2010 and puts PostgreSQL's code and the index in
 * `meta.driverAdapterError.cause`.
 */
export function uniqueViolation(error: unknown): 'registration_taken' | 'name_taken' | null {
  const cause = (
    error as {
      meta?: { driverAdapterError?: { cause?: { originalCode?: string; constraint?: { index?: string } } } };
    }
  )?.meta?.driverAdapterError?.cause;
  if (cause?.originalCode !== '23505') return null;
  if (cause.constraint?.index === 'organizations_registration_key') return 'registration_taken';
  if (cause.constraint?.index === 'organizations_tenant_id_name_key') return 'name_taken';
  return null;
}
