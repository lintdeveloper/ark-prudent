import { type ActivityEntry, type AuditEntry, PARTY_ACTIVITY_TYPES } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import { Keyset, type PageRequest } from '../../../../infrastructure/keyset';
import type { Page } from '../../../../infrastructure/response-envelope';

/** Oldest first, by the trail's own sequence (ADR-035). */
const ACTIVITY_ORDER = new Keyset([{ sql: Prisma.sql`a.seq`, kind: 'bigint' }], 'asc');

/**
 * A transaction's history from the audit trail, oldest first. Prudent sees every entry; a party sees
 * the kinds in PARTY_ACTIVITY_TYPES. Row-level security applies the same rule underneath (and the
 * transaction's own visibility); this filter keeps the query honest about it.
 */
export async function readTransactionActivity(
  tx: Tx,
  member: Member,
  transactionId: string,
  page: PageRequest,
): Promise<Page<ActivityEntry>> {
  const kinds =
    member.organization.type === 'prudent'
      ? Prisma.sql`TRUE`
      : Prisma.sql`a.event_type = ANY(${[...PARTY_ACTIVITY_TYPES]}::text[])`;
  const rows = await tx.$queryRaw<
    {
      seq: bigint;
      id: string;
      type: string;
      at: Date;
      payload: Record<string, unknown>;
      byId: string | null;
      byName: string | null;
      pageKey: string[];
    }[]
  >`
    SELECT a.seq, a.id::text, a.event_type AS type, a.recorded_at AS at, a.payload,
           u.id::text AS "byId", u.display_name AS "byName", ${ACTIVITY_ORDER.select()}
      FROM audit_events a
      LEFT JOIN users u ON u.id::text = a.payload ->> 'byUserId'
     WHERE a.payload ? 'transactionId' AND a.payload ->> 'transactionId' = ${transactionId}
       AND ${kinds} AND ${ACTIVITY_ORDER.after(page)}
     ORDER BY ${ACTIVITY_ORDER.orderBy()}
     ${ACTIVITY_ORDER.limit(page)}`;
  return ACTIVITY_ORDER.page(rows, page, (kept) =>
    kept.map((r) => {
      const { byUserId: _by, transactionId: _tx, ...details } = r.payload;
      return {
        seq: r.seq.toString(),
        id: r.id,
        type: r.type,
        at: iso(r.at)!,
        by: r.byId ? { id: r.byId, name: r.byName ?? '' } : null,
        details,
      };
    }),
  );
}

/** One page of the tenant's trail after `afterSeq`, oldest first; `perPage + 1` rows tell if there is more. */
export async function readAuditEntries(
  tx: Tx,
  page: { afterSeq: bigint; perPage: number; type?: string },
): Promise<{ entries: AuditEntry[]; more: boolean }> {
  const type = page.type ? Prisma.sql`AND event_type = ${page.type}` : Prisma.empty;
  const rows = await tx.$queryRaw<
    {
      seq: bigint;
      id: string;
      type: string;
      at: Date;
      payload: Record<string, unknown>;
      prevHash: string;
      hash: string;
    }[]
  >`
    SELECT seq, id::text, event_type AS type, recorded_at AS at, payload, prev_hash AS "prevHash", hash
      FROM audit_events
     WHERE seq > ${page.afterSeq} ${type}
     ORDER BY seq
     LIMIT ${page.perPage + 1}`;
  return {
    entries: rows.slice(0, page.perPage).map((r) => ({ ...r, seq: r.seq.toString(), at: iso(r.at)! })),
    more: rows.length > page.perPage,
  };
}
