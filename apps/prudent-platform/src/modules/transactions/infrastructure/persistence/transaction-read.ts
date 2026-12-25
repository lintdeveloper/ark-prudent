import { evaluateShortfall } from '../../../alerts/domain/model/shortfall';
import type { Transaction } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { outstandingPrincipal } from '../../domain/exposure';
import { visibleTransactions } from './visibility';
import { Keyset, type PageRequest } from '../../../../infrastructure/keyset';
import type { Page } from '../../../../infrastructure/response-envelope';

/** One row of the transaction read model. Money is selected as text and parsed to bigint. */
type TransactionRow = {
  id: string;
  reference: string;
  status: 'active' | 'closed';
  investeeId: string;
  investeeName: string;
  investorId: string;
  investorName: string;
  commodity: string;
  unit: string;
  currency: string;
  capital: string;
  repaid: string;
  expectedVolume: string;
  procurementPrice: string;
  projectedSalePrice: string;
  startDate: string;
  maturityDate: string;
  thresholdBps: number;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  closedById: string | null;
  closedByName: string | null;
  closureReason: string | null;
  verifiedReportId: string | null;
  verifiedReference: string | null;
  verifiedRevision: number | null;
  verifiedVolume: string | null;
  verifiedAt: Date | null;
};

/**
 * Which published report states a transaction's current verified position: the latest PERIOD, then
 * the latest publication. Shared by the verified metrics and the alert rule (ADR-027), so the two
 * can never disagree; an amendment of an older period moves neither.
 */
export const CURRENT_VERIFIED_ORDER = Prisma.sql`m.period_end DESC, m.published_at DESC, m.id DESC`;

export type TransactionView = Transaction & { capital: bigint; repaid: bigint };

/** Read the transactions `member` may see, optionally one by id. Scoped in SQL, then by RLS. */
/** The book's order: by reference, then id. Keyset paging seeks on the same key (ADR-035). */
const TRANSACTION_ORDER = new Keyset(
  [
    { sql: Prisma.sql`t.reference`, kind: 'text' },
    { sql: Prisma.sql`t.id`, kind: 'uuid' },
  ],
  'asc',
);

export async function readTransactions(tx: Tx, member: Member, id?: string): Promise<TransactionView[]> {
  return (await queryTransactions(tx, member, id ? Prisma.sql`t.id = ${id}::uuid` : Prisma.sql`TRUE`)).map(
    toView,
  );
}

/** One page of the transactions the member can see, sought in SQL. */
export async function readTransactionPage(
  tx: Tx,
  member: Member,
  page: PageRequest,
): Promise<Page<Transaction>> {
  const rows = await queryTransactions(
    tx,
    member,
    TRANSACTION_ORDER.after(page),
    TRANSACTION_ORDER.limit(page),
  );
  return TRANSACTION_ORDER.page(rows, page, (kept) => kept.map((r) => toTransactionWire(toView(r))));
}

async function queryTransactions(
  tx: Tx,
  member: Member,
  where: Prisma.Sql,
  limit: Prisma.Sql = Prisma.empty,
): Promise<(TransactionRow & { pageKey: string[] })[]> {
  return tx.$queryRaw<(TransactionRow & { pageKey: string[] })[]>`
    SELECT t.id::text AS id, t.reference, t.status,
           t.investee_org_id::text AS "investeeId", ie.name AS "investeeName",
           t.investor_org_id::text AS "investorId", ir.name AS "investorName",
           t.commodity, t.unit, t.currency,
           t.capital_deployed_kobo::text AS capital,
           COALESCE((SELECT SUM(r.amount_kobo) FROM principal_repayments r WHERE r.transaction_id = t.id), 0)::text AS repaid,
           t.expected_volume::text AS "expectedVolume",
           t.procurement_price_kobo::text AS "procurementPrice",
           t.projected_sale_price_kobo::text AS "projectedSalePrice",
           to_char(t.start_date, 'YYYY-MM-DD') AS "startDate",
           to_char(t.maturity_date, 'YYYY-MM-DD') AS "maturityDate",
           t.deviation_threshold_bps AS "thresholdBps",
           t.created_at AS "createdAt", t.updated_at AS "updatedAt",
           t.closed_at AS "closedAt", cb.id::text AS "closedById", cb.display_name AS "closedByName",
           t.closure_reason AS "closureReason",
           v.id::text AS "verifiedReportId", v.reference AS "verifiedReference", v.revision AS "verifiedRevision",
           v.verified_volume::text AS "verifiedVolume", v.published_at AS "verifiedAt",
           ${TRANSACTION_ORDER.select()}
      FROM transactions t
      JOIN organizations ie ON ie.id = t.investee_org_id
      JOIN organizations ir ON ir.id = t.investor_org_id
      LEFT JOIN users cb ON cb.id = t.closed_by_user_id
      -- The current PUBLISHED verification (A3: drafts never move a metric; a superseded report has
      -- been replaced by its amendment). Current means the latest PERIOD, so amending an older
      -- report never displaces a later one.
      LEFT JOIN LATERAL (
        SELECT m.id, m.reference, m.revision, m.verified_volume, m.published_at
          FROM monitoring_reports m
         WHERE m.transaction_id = t.id AND m.status = 'published' AND m.verified_volume IS NOT NULL
         ORDER BY ${CURRENT_VERIFIED_ORDER}
         LIMIT 1) v ON TRUE
     WHERE ${visibleTransactions(member)} AND ${where}
     ORDER BY ${TRANSACTION_ORDER.orderBy()}
     ${limit}`;
}

function toView(r: TransactionRow): TransactionView {
  const capital = BigInt(r.capital);
  const repaid = BigInt(r.repaid);
  return {
    id: r.id,
    reference: r.reference,
    status: r.status,
    investee: { id: r.investeeId, name: r.investeeName },
    investor: { id: r.investorId, name: r.investorName },
    commodity: r.commodity,
    unit: r.unit,
    currency: r.currency,
    capitalDeployed: r.capital,
    principalRepaid: r.repaid,
    outstandingPrincipal: outstandingPrincipal({
      capitalDeployed: capital,
      principalRepaid: repaid,
    }).toString(),
    expectedVolume: r.expectedVolume,
    procurementPrice: r.procurementPrice,
    projectedSalePrice: r.projectedSalePrice,
    startDate: r.startDate,
    maturityDate: r.maturityDate,
    deviationThresholdBps: r.thresholdBps,
    verified:
      r.verifiedReportId && r.verifiedVolume && r.verifiedAt
        ? {
            verifiedVolume: r.verifiedVolume,
            expectedVolume: r.expectedVolume,
            shortfallBps: evaluateShortfall({
              expectedVolume: r.expectedVolume,
              verifiedVolume: r.verifiedVolume,
              thresholdBps: r.thresholdBps,
            }).shortfallBps,
            report: {
              id: r.verifiedReportId,
              reference: r.verifiedReference!,
              revision: r.verifiedRevision!,
            },
            publishedAt: r.verifiedAt.toISOString(),
          }
        : null,
    closed:
      r.closedAt && r.closedById
        ? {
            at: r.closedAt.toISOString(),
            by: { id: r.closedById, name: r.closedByName ?? '' },
            reason: r.closureReason ?? '',
          }
        : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    capital,
    repaid,
  };
}

/** Strip the internal bigint fields before a view leaves the API (JSON cannot carry bigint). */
export const toTransactionWire = ({ capital: _c, repaid: _r, ...wire }: TransactionView): Transaction => wire;

export const iso = (v: Date | string | null): string | null =>
  v === null ? null : (v instanceof Date ? v : new Date(v)).toISOString();
