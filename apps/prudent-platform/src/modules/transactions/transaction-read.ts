import type { Transaction } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../organizations/domain/membership';
import { outstandingPrincipal } from './exposure';
import { visibleTransactions } from './visibility';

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
};

export type TransactionView = Transaction & { capital: bigint; repaid: bigint };

/** Read the transactions `member` may see, optionally one by id. Scoped in SQL, then by RLS. */
export async function readTransactions(tx: Tx, member: Member, id?: string): Promise<TransactionView[]> {
  const byId = id ? Prisma.sql`AND t.id = ${id}::uuid` : Prisma.empty;
  const rows = await tx.$queryRaw<TransactionRow[]>`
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
           t.created_at AS "createdAt", t.updated_at AS "updatedAt"
      FROM transactions t
      JOIN organizations ie ON ie.id = t.investee_org_id
      JOIN organizations ir ON ir.id = t.investor_org_id
     WHERE ${visibleTransactions(member)} ${byId}
     ORDER BY t.reference, t.id`;
  return rows.map(toView);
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
