/**
 * Exposure arithmetic. Pure and bigint-only: money is integer kobo and never touches floating point.
 * Every figure is derived from capital deployed and the repayment ledger; none is stored.
 */
export type Position = { capitalDeployedKobo: bigint; principalRepaidKobo: bigint };

export type ExposureTotals = {
  transactionCount: number;
  capitalDeployedKobo: bigint;
  principalRepaidKobo: bigint;
  outstandingPrincipalKobo: bigint;
};

export function outstandingPrincipal(p: Position): bigint {
  if (p.capitalDeployedKobo < 0n || p.principalRepaidKobo < 0n)
    throw new RangeError('amounts cannot be negative');
  // The database refuses over-repayment; reaching this means a broken invariant, so say so loudly.
  if (p.principalRepaidKobo > p.capitalDeployedKobo)
    throw new RangeError('principal repaid exceeds capital deployed');
  return p.capitalDeployedKobo - p.principalRepaidKobo;
}

export function totalExposure(positions: readonly Position[]): ExposureTotals {
  let capital = 0n;
  let repaid = 0n;
  let outstanding = 0n;
  for (const p of positions) {
    capital += p.capitalDeployedKobo;
    repaid += p.principalRepaidKobo;
    outstanding += outstandingPrincipal(p);
  }
  return {
    transactionCount: positions.length,
    capitalDeployedKobo: capital,
    principalRepaidKobo: repaid,
    outstandingPrincipalKobo: outstanding,
  };
}

/** Group positions by investor, keeping first-seen order. */
export function exposureByInvestor<P extends Position & { investorId: string; investorName: string }>(
  positions: readonly P[],
): { id: string; name: string; totals: ExposureTotals }[] {
  const groups = new Map<string, { name: string; items: P[] }>();
  for (const p of positions) {
    const g = groups.get(p.investorId) ?? { name: p.investorName, items: [] };
    g.items.push(p);
    groups.set(p.investorId, g);
  }
  return [...groups].map(([id, g]) => ({ id, name: g.name, totals: totalExposure(g.items) }));
}

export const toWire = (t: ExposureTotals, currency: string) => ({
  currency,
  transactionCount: t.transactionCount,
  capitalDeployedKobo: t.capitalDeployedKobo.toString(),
  principalRepaidKobo: t.principalRepaidKobo.toString(),
  outstandingPrincipalKobo: t.outstandingPrincipalKobo.toString(),
});
