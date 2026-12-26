import type {
  EvidenceView,
  PersonRef
} from '../types.js';
import type { Activity, Alert, Market, Milestone, Org, Person, Recommendation, Repayment, Report, Store, Tx } from './model.js';
import { naira } from './model.js';

export const P = {
  admin: 'Prudent Administrator',
  analyst: 'Prudent Analyst',
  verifier: 'Prudent Verifier',
};

/** A sample Prudent person as a report cites them; ids match the seed's `user-<key>`. */
export const who = (key: keyof typeof P): PersonRef => ({ id: `user-${key}`, name: P[key] });

export function evidence(id: string, name: string, type: string, sizeBytes: number, addedBy: string, addedOn: string): EvidenceView {
  return { id, name, type, sizeBytes, addedBy, addedOn };
}

export function seed(): Store {
  const orgs: Org[] = [
    { id: 'org-prudent', type: 'prudent', name: 'Prudent Monitoring', status: 'active', cacNumber: null, verified: null, contact: { email: 'ops@prudent.example', phone: '+234 1 000 0000', address: 'Victoria Island, Lagos' } },
    { id: 'org-investor-a', type: 'investor', name: 'Investor A', status: 'active', cacNumber: 'RC 1402219', verified: { by: P.admin, on: '2026-09-12', reference: 'CAC-SEARCH-88121' }, contact: { email: 'treasury@investor-a.example', phone: '+234 803 000 1111', address: 'Ikoyi, Lagos' } },
    { id: 'org-investor-b', type: 'investor', name: 'Investor B', status: 'active', cacNumber: 'RC 1655034', verified: { by: P.admin, on: '2026-08-30', reference: 'CAC-SEARCH-87410' }, contact: { email: 'finance@investor-b.example', phone: '+234 809 000 2222', address: 'Wuse II, Abuja' } },
    { id: 'org-alpha', type: 'investee', name: 'Alpha Commodities', status: 'active', cacNumber: 'RC 998812', verified: { by: P.admin, on: '2026-09-20', reference: 'CAC-SEARCH-88340' }, contact: { email: 'accounts@alpha.example', phone: '+234 802 000 3333', address: 'Kano Road, Kano' } },
    { id: 'org-horizon', type: 'investee', name: 'Horizon Trading', status: 'active', cacNumber: 'RC 1120456', verified: { by: P.admin, on: '2026-10-02', reference: 'CAC-SEARCH-88702' }, contact: { email: 'hello@horizon.example', phone: '+234 805 000 4444', address: 'Makurdi, Benue' } },
    { id: 'org-meridian', type: 'investee', name: 'Meridian Minerals', status: 'active', cacNumber: 'RC 1733901', verified: null, contact: { email: 'ops@meridian.example', phone: '+234 806 000 5555', address: 'Jos, Plateau' } },
  ];
  const person = (key: string, name: string, email: string, organizationId: string, role: string, status: Person['status'] = 'active'): Person =>
    ({ key, id: `user-${key}`, name, email, organizationId, role, status });
  const people: Person[] = [
    person('admin', P.admin, 'admin@demo.arkprudent.app', 'org-prudent', 'prudent_admin'),
    person('analyst', P.analyst, 'analyst@demo.arkprudent.app', 'org-prudent', 'prudent_analyst'),
    person('verifier', P.verifier, 'verifier@demo.arkprudent.app', 'org-prudent', 'prudent_verifier'),
    person('investor-a', 'Investor A User', 'investor.a@demo.arkprudent.app', 'org-investor-a', 'investor'),
    person('investor-a-2', 'Adaeze Okafor', 'adaeze@investor-a.example', 'org-investor-a', 'investor'),
    person('investor-b', 'Investor B User', 'investor.b@demo.arkprudent.app', 'org-investor-b', 'investor'),
    person('alpha-user', 'Alpha Commodities User', 'alpha@demo.arkprudent.app', 'org-alpha', 'investee'),
    person('alpha-2', 'Musa Bello', 'musa@alpha.example', 'org-alpha', 'investee', 'suspended'),
    person('horizon-user', 'Horizon Trading User', 'horizon@demo.arkprudent.app', 'org-horizon', 'investee'),
    person('meridian-user', 'Meridian Minerals User', 'meridian@demo.arkprudent.app', 'org-meridian', 'investee'),
  ];
  const txs: Tx[] = [
    { id: 'tx-alpha-sesame', reference: 'TX-ALPHA-SESAME', commodity: 'Sesame', investeeId: 'org-alpha', investorId: 'org-investor-a', capital: naira(100_000_000), expectedVolume: 100, procurementPrice: naira(1_000_000), projectedSalePrice: naira(1_250_000), thresholdPct: 10, start: '2026-10-01', maturity: '2027-03-31', agreement: 'IA-ALPHA-2026-001', closed: null },
    { id: 'tx-horizon-soybeans', reference: 'TX-HORIZON-SOYBEANS', commodity: 'Soybeans', investeeId: 'org-horizon', investorId: 'org-investor-a', capital: naira(50_000_000), expectedVolume: 100, procurementPrice: naira(500_000), projectedSalePrice: naira(620_000), thresholdPct: 10, start: '2026-10-15', maturity: '2027-04-15', agreement: 'IA-HORIZON-2026-001', closed: null },
    { id: 'tx-meridian-lithium', reference: 'TX-MERIDIAN-LITHIUM', commodity: 'Lithium', investeeId: 'org-meridian', investorId: 'org-investor-b', capital: naira(60_000_000), expectedVolume: 20, procurementPrice: naira(3_000_000), projectedSalePrice: naira(3_600_000), thresholdPct: 10, start: '2026-09-01', maturity: '2027-06-30', agreement: 'IA-MERIDIAN-2026-001', closed: null },
  ];
  const repayments: Repayment[] = [
    { id: 'rp-alpha-001', txId: 'tx-alpha-sesame', reference: 'RCPT-ALPHA-001', amount: naira(20_000_000), receivedOn: '2026-12-01', kind: 'repayment', reverses: null, reversedBy: null, recordedBy: P.admin },
    { id: 'rp-meridian-001', txId: 'tx-meridian-lithium', reference: 'RCPT-MERIDIAN-001', amount: naira(10_000_000), receivedOn: '2026-11-20', kind: 'repayment', reverses: null, reversedBy: null, recordedBy: P.admin },
  ];
  const base = { revision: 1, returnRemarks: null, supersedes: null, amendmentReason: null };
  const reports: Report[] = [
    {
      ...base, id: 'rep-0001', reference: 'PMR-2026-0001', txId: 'tx-alpha-sesame', status: 'published',
      period: { from: '2026-10-01', to: '2026-11-25' }, visitDate: '2026-11-24', procuredVolume: 85, stockOnHand: 80,
      summary: 'Warehouse visit at Kano Road. 85 t of cleaned sesame procured against 100 t agreed; 80 t in stock, 5 t moved to the cleaning line. Two suppliers delayed deliveries after the harvest window closed early.',
      issuesFound: true, author: P.analyst, contributors: [who('analyst')], submittedOn: '2026-11-26', publishedOn: '2026-11-28', publishedBy: P.verifier,
      evidence: [evidence('ev-1', 'warehouse-stock-count.pdf', 'application/pdf', 1_284_112, P.analyst, '2026-11-24'), evidence('ev-2', 'bay-3-photo.jpg', 'image/jpeg', 2_410_877, P.analyst, '2026-11-24')],
    },
    {
      ...base, id: 'rep-0002', reference: 'PMR-2026-0002', txId: 'tx-horizon-soybeans', status: 'published',
      period: { from: '2026-10-15', to: '2026-12-03' }, visitDate: '2026-12-02', procuredVolume: 96, stockOnHand: 94,
      summary: 'Makurdi aggregation centre. 96 t procured, 94 t bagged and stored; moisture readings within contract (below 13 %). Remaining 4 t contracted for delivery by 20 December.',
      issuesFound: false, author: P.analyst, contributors: [who('analyst')], submittedOn: '2026-12-03', publishedOn: '2026-12-05', publishedBy: P.verifier,
      evidence: [evidence('ev-3', 'moisture-readings.pdf', 'application/pdf', 402_331, P.analyst, '2026-12-02')],
    },
    {
      ...base, id: 'rep-0003', reference: 'PMR-2026-0003', txId: 'tx-meridian-lithium', status: 'published',
      period: { from: '2026-09-01', to: '2026-11-22' }, visitDate: '2026-11-21', procuredVolume: 18.5, stockOnHand: 18.5,
      summary: 'Jos processing yard. 18.5 t of lithium ore concentrate procured and assayed; grade certificates on file. Security at the yard improved since the September visit.',
      issuesFound: false, author: P.analyst, contributors: [who('analyst')], submittedOn: '2026-11-22', publishedOn: '2026-11-25', publishedBy: P.verifier,
      evidence: [evidence('ev-4', 'assay-certificate.pdf', 'application/pdf', 812_004, P.analyst, '2026-11-21')],
    },
    {
      ...base, id: 'rep-0004', reference: 'PMR-2026-0004', txId: 'tx-alpha-sesame', status: 'draft',
      period: { from: '2026-11-26', to: '2026-12-22' }, visitDate: '2026-12-22', procuredVolume: 92, stockOnHand: 88,
      summary: 'Follow-up visit. Delayed supplier delivered 7 t; procurement now 92 t. Stock count in progress.',
      issuesFound: null, author: P.analyst, contributors: [who('analyst')], submittedOn: null, publishedOn: null, publishedBy: null, evidence: [],
    },
    {
      ...base, id: 'rep-0005', reference: 'PMR-2026-0005', txId: 'tx-horizon-soybeans', status: 'submitted',
      period: { from: '2026-12-04', to: '2026-12-21' }, visitDate: '2026-12-21', procuredVolume: 100, stockOnHand: 99,
      summary: 'Final procurement visit. All 100 t delivered; 99 t in store after 1 t sampling loss. Fumigation certificate obtained.',
      issuesFound: null, author: P.analyst, contributors: [who('analyst')], submittedOn: '2026-12-22', publishedOn: null, publishedBy: null,
      evidence: [evidence('ev-5', 'fumigation-certificate.pdf', 'application/pdf', 220_918, P.analyst, '2026-12-21')],
    },
    {
      ...base, id: 'rep-0006', reference: 'PMR-2026-0006', txId: 'tx-meridian-lithium', status: 'submitted',
      period: { from: '2026-11-23', to: '2026-12-19' }, visitDate: '2026-12-18', procuredVolume: 19.2, stockOnHand: 19.2,
      summary: 'Second visit. 0.7 t added since the last report; assay pending for the new lot. The administrator attached the off-taker letter.',
      issuesFound: null, author: P.analyst, contributors: [who('analyst'), who('admin')], submittedOn: '2026-12-20', publishedOn: null, publishedBy: null,
      evidence: [evidence('ev-6', 'yard-photo.webp', 'image/webp', 1_022_331, P.analyst, '2026-12-18'), evidence('ev-7', 'offtaker-letter.pdf', 'application/pdf', 140_220, P.admin, '2026-12-19')],
    },
  ];
  const alerts: Alert[] = [
    {
      id: 'al-1', txId: 'tx-alpha-sesame', rule: 'procurement_shortfall', title: 'Procurement 15 % below the agreed volume', severity: 'high', status: 'open', raisedOn: '2026-11-28',
      observations: [{ on: '2026-11-28', detail: '85 t procured of 100 t agreed — 15 % short against a 10 % threshold.', report: 'PMR-2026-0001' }],
      acknowledged: null, resolved: null,
    },
    {
      id: 'al-2', txId: 'tx-meridian-lithium', rule: 'price_stale', title: 'Lithium price older than its series allows', severity: 'medium', status: 'acknowledged', raisedOn: '2026-12-15',
      observations: [{ on: '2026-12-15', detail: 'Last lithium price is for October; the monthly series is stale after 45 days.', report: null }],
      acknowledged: { by: P.analyst, on: '2026-12-16', note: 'Source publishes with a lag; checking an alternative series.' }, resolved: null,
    },
    {
      id: 'al-3', txId: 'tx-horizon-soybeans', rule: 'procurement_shortfall', title: 'Procurement 12 % below the agreed volume', severity: 'high', status: 'resolved', raisedOn: '2026-11-10',
      observations: [{ on: '2026-11-10', detail: '88 t procured of 100 t agreed — 12 % short.', report: null }],
      acknowledged: { by: P.analyst, on: '2026-11-11', note: 'Late deliveries expected this week.' },
      resolved: { by: P.verifier, on: '2026-12-05', note: 'PMR-2026-0002 verifies 96 t, within the threshold.' },
    },
  ];
  const recommendations: Recommendation[] = [
    { id: 'rec-1', txId: 'tx-alpha-sesame', title: 'Contract a second supplier for the remaining 15 t', detail: 'Both delayed suppliers are in the same district; add one outside Kano to reduce concentration.', priority: 'high', responsible: 'investee', status: 'open', recordedBy: P.analyst, recordedOn: '2026-11-28', closureNote: null },
    { id: 'rec-2', txId: 'tx-alpha-sesame', title: 'Weekly stock counts until procurement completes', detail: 'Send a signed stock count every Friday until 100 t is reached.', priority: 'medium', responsible: 'investee', status: 'open', recordedBy: P.analyst, recordedOn: '2026-11-28', closureNote: null },
    { id: 'rec-3', txId: 'tx-horizon-soybeans', title: 'Insure stock in store against fire and theft', detail: 'Policy should name the investor as loss payee.', priority: 'medium', responsible: 'investee', status: 'done', recordedBy: P.analyst, recordedOn: '2026-10-30', closureNote: 'Policy seen: names Investor A as loss payee.' },
    { id: 'rec-4', txId: 'tx-meridian-lithium', title: 'Agree a price source for lithium valuation', detail: 'The monthly series lags; agree a second source with the investor.', priority: 'low', responsible: 'prudent', status: 'open', recordedBy: P.analyst, recordedOn: '2026-12-16', closureNote: null },
  ];
  const milestones: Milestone[] = [
    { id: 'ms-1', txId: 'tx-alpha-sesame', kind: 'procurement_volume', title: 'Procure 100 t of sesame', dueDate: '2026-12-31', target: 100, confirmed: null },
    { id: 'ms-2', txId: 'tx-alpha-sesame', kind: 'principal_repayment', title: 'Repay ₦50m of principal', dueDate: '2027-01-31', target: 50_000_000, confirmed: null },
    { id: 'ms-3', txId: 'tx-alpha-sesame', kind: 'activity', title: 'Fumigation certificate for stored sesame', dueDate: '2026-12-15', target: 1, confirmed: null },
    { id: 'ms-4', txId: 'tx-horizon-soybeans', kind: 'procurement_volume', title: 'Procure 100 t of soybeans', dueDate: '2026-12-20', target: 100, confirmed: null },
    { id: 'ms-5', txId: 'tx-horizon-soybeans', kind: 'principal_repayment', title: 'Repay ₦25m of principal', dueDate: '2027-02-28', target: 25_000_000, confirmed: null },
    { id: 'ms-6', txId: 'tx-meridian-lithium', kind: 'procurement_volume', title: 'Procure 18 t of ore concentrate', dueDate: '2026-11-30', target: 18, confirmed: null },
    { id: 'ms-7', txId: 'tx-meridian-lithium', kind: 'principal_repayment', title: 'Repay ₦30m of principal', dueDate: '2027-03-31', target: 30_000_000, confirmed: null },
  ];
  const market: Market[] = [
    { txId: 'tx-alpha-sesame', commodity: 'Sesame', pricePerTonne: naira(1_180_000), currency: 'NGN', sourcePrice: 'Quoted in naira', source: 'Sample price (no public series for sesame)', sourceUrl: 'https://www.imf.org/en/Research/commodity-prices', period: 'December 2026', fetchedOn: '2026-12-24', freshness: 'current' },
    { txId: 'tx-horizon-soybeans', commodity: 'Soybeans', pricePerTonne: naira(623_200), currency: 'NGN', sourcePrice: 'US$410 / t at ₦1,520 / US$', source: 'IMF Primary Commodity Prices (PSOYB)', sourceUrl: 'https://www.imf.org/en/Research/commodity-prices', period: 'November 2026', fetchedOn: '2026-12-24', freshness: 'current' },
    { txId: 'tx-meridian-lithium', commodity: 'Lithium', pricePerTonne: naira(3_450_000), currency: 'NGN', sourcePrice: 'US$2,270 / t at ₦1,520 / US$', source: 'Lithium carbonate 99 % (monthly)', sourceUrl: 'https://www.imf.org/en/Research/commodity-prices', period: 'October 2026', fetchedOn: '2026-12-24', freshness: 'stale' },
  ];
  const act = (id: string, on: string, actor: string, text: string, txId: string | null): Activity => ({ id, on, actor, text, txId, transaction: null });
  const activity: Activity[] = [
    act('a1', '2026-09-01', P.admin, 'Opened TX-MERIDIAN-LITHIUM for Investor B: ₦60,000,000.00', 'tx-meridian-lithium'),
    act('a2', '2026-10-01', P.admin, 'Opened TX-ALPHA-SESAME for Investor A: ₦100,000,000.00', 'tx-alpha-sesame'),
    act('a3', '2026-10-15', P.admin, 'Opened TX-HORIZON-SOYBEANS for Investor A: ₦50,000,000.00', 'tx-horizon-soybeans'),
    act('a4', '2026-11-20', P.admin, 'Recorded repayment RCPT-MERIDIAN-001: ₦10,000,000.00', 'tx-meridian-lithium'),
    act('a5', '2026-11-25', P.verifier, 'Published PMR-2026-0003', 'tx-meridian-lithium'),
    act('a6', '2026-11-28', P.verifier, 'Published PMR-2026-0001 — issues found', 'tx-alpha-sesame'),
    act('a7', '2026-11-28', 'System', 'Raised alert: procurement 15 % below the agreed volume', 'tx-alpha-sesame'),
    act('a8', '2026-12-01', P.admin, 'Recorded repayment RCPT-ALPHA-001: ₦20,000,000.00', 'tx-alpha-sesame'),
    act('a9', '2026-12-05', P.verifier, 'Published PMR-2026-0002', 'tx-horizon-soybeans'),
    act('a10', '2026-12-05', P.verifier, 'Resolved alert: procurement 12 % below the agreed volume', 'tx-horizon-soybeans'),
    act('a11', '2026-12-15', 'System', 'Raised alert: lithium price older than its series allows', 'tx-meridian-lithium'),
    { ...act('a12', '2026-12-20', P.analyst, 'Submitted PMR-2026-0006 for verification', 'tx-meridian-lithium'), internal: true },
    { ...act('a13', '2026-12-22', P.analyst, 'Submitted PMR-2026-0005 for verification', 'tx-horizon-soybeans'), internal: true },
  ];
  return { orgs, people, txs, repayments, reports, alerts, recommendations, milestones, market, activity, seq: 100 };
}
