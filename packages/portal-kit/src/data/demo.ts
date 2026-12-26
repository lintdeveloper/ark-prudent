import type { OrganizationType } from '@ark-prudent/contracts';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ActionResult,
  ActivityView,
  AlertStatus,
  AlertView,
  EvidenceView,
  Kobo,
  MarketView,
  MilestoneView,
  OrganizationView,
  PersonView,
  PortalData,
  RecommendationView,
  RepaymentView,
  ReportStatus,
  ReportView,
  TransactionDetail,
  TransactionSummary,
  Viewer,
} from './types.js';

/**
 * The sample book, in memory. Capital, investors, investees, commodities, repayments and Alpha's
 * 100 t / 10 % threshold follow `packages/database/src/sample-data.ts` (and through it the
 * assessment); reports, alerts, milestones, prices and people beyond the seed are FICTIONAL, made up
 * so every screen has something to show. Actions change this store for the life of the server
 * process — restart it to start over.
 */

/** The demo's "today", so overdue and freshness read the same on every run. */
export const DEMO_TODAY = '2026-12-26';

const naira = (n: number): Kobo => (BigInt(Math.round(n * 100))).toString();
const add = (...xs: Kobo[]): Kobo => xs.reduce((a, b) => (BigInt(a) + BigInt(b)).toString(), '0');
const sub = (a: Kobo, b: Kobo): Kobo => (BigInt(a) - BigInt(b)).toString();
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

type Org = OrganizationView;
type Person = PersonView & { key: string };
type Tx = {
  id: string;
  reference: string;
  commodity: string;
  investeeId: string;
  investorId: string;
  capital: Kobo;
  expectedVolume: number;
  procurementPrice: Kobo;
  projectedSalePrice: Kobo;
  thresholdPct: number;
  start: string;
  maturity: string;
  agreement: string;
  closed: { on: string; by: string; reason: string } | null;
};
type Repayment = RepaymentView & { txId: string };
type Report = Omit<ReportView, 'transaction'> & { txId: string };
type Alert = Omit<AlertView, 'transaction'> & { txId: string };
type Recommendation = Omit<RecommendationView, 'transaction'> & { txId: string };
type Milestone = {
  id: string;
  txId: string;
  kind: MilestoneView['kind'];
  title: string;
  dueDate: string;
  target: number;
  confirmed: string | null;
};
type Market = Omit<MarketView, 'stockValue' | 'coverPct'> & { txId: string };
type Activity = ActivityView & { txId: string | null; internal?: boolean };

type Store = {
  orgs: Org[];
  people: Person[];
  txs: Tx[];
  repayments: Repayment[];
  reports: Report[];
  alerts: Alert[];
  recommendations: Recommendation[];
  milestones: Milestone[];
  market: Market[];
  activity: Activity[];
  seq: number;
};

const P = {
  admin: 'Prudent Administrator',
  analyst: 'Prudent Analyst',
  verifier: 'Prudent Verifier',
};

function evidence(id: string, name: string, type: string, sizeBytes: number, addedBy: string, addedOn: string): EvidenceView {
  return { id, name, type, sizeBytes, addedBy, addedOn };
}

function seed(): Store {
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
      issuesFound: true, author: P.analyst, contributors: [P.analyst], submittedOn: '2026-11-26', publishedOn: '2026-11-28', publishedBy: P.verifier,
      evidence: [evidence('ev-1', 'warehouse-stock-count.pdf', 'application/pdf', 1_284_112, P.analyst, '2026-11-24'), evidence('ev-2', 'bay-3-photo.jpg', 'image/jpeg', 2_410_877, P.analyst, '2026-11-24')],
    },
    {
      ...base, id: 'rep-0002', reference: 'PMR-2026-0002', txId: 'tx-horizon-soybeans', status: 'published',
      period: { from: '2026-10-15', to: '2026-12-03' }, visitDate: '2026-12-02', procuredVolume: 96, stockOnHand: 94,
      summary: 'Makurdi aggregation centre. 96 t procured, 94 t bagged and stored; moisture readings within contract (below 13 %). Remaining 4 t contracted for delivery by 20 December.',
      issuesFound: false, author: P.analyst, contributors: [P.analyst], submittedOn: '2026-12-03', publishedOn: '2026-12-05', publishedBy: P.verifier,
      evidence: [evidence('ev-3', 'moisture-readings.pdf', 'application/pdf', 402_331, P.analyst, '2026-12-02')],
    },
    {
      ...base, id: 'rep-0003', reference: 'PMR-2026-0003', txId: 'tx-meridian-lithium', status: 'published',
      period: { from: '2026-09-01', to: '2026-11-22' }, visitDate: '2026-11-21', procuredVolume: 18.5, stockOnHand: 18.5,
      summary: 'Jos processing yard. 18.5 t of lithium ore concentrate procured and assayed; grade certificates on file. Security at the yard improved since the September visit.',
      issuesFound: false, author: P.analyst, contributors: [P.analyst], submittedOn: '2026-11-22', publishedOn: '2026-11-25', publishedBy: P.verifier,
      evidence: [evidence('ev-4', 'assay-certificate.pdf', 'application/pdf', 812_004, P.analyst, '2026-11-21')],
    },
    {
      ...base, id: 'rep-0004', reference: 'PMR-2026-0004', txId: 'tx-alpha-sesame', status: 'draft',
      period: { from: '2026-11-26', to: '2026-12-22' }, visitDate: '2026-12-22', procuredVolume: 92, stockOnHand: 88,
      summary: 'Follow-up visit. Delayed supplier delivered 7 t; procurement now 92 t. Stock count in progress.',
      issuesFound: null, author: P.analyst, contributors: [P.analyst], submittedOn: null, publishedOn: null, publishedBy: null, evidence: [],
    },
    {
      ...base, id: 'rep-0005', reference: 'PMR-2026-0005', txId: 'tx-horizon-soybeans', status: 'submitted',
      period: { from: '2026-12-04', to: '2026-12-21' }, visitDate: '2026-12-21', procuredVolume: 100, stockOnHand: 99,
      summary: 'Final procurement visit. All 100 t delivered; 99 t in store after 1 t sampling loss. Fumigation certificate obtained.',
      issuesFound: null, author: P.analyst, contributors: [P.analyst], submittedOn: '2026-12-22', publishedOn: null, publishedBy: null,
      evidence: [evidence('ev-5', 'fumigation-certificate.pdf', 'application/pdf', 220_918, P.analyst, '2026-12-21')],
    },
    {
      ...base, id: 'rep-0006', reference: 'PMR-2026-0006', txId: 'tx-meridian-lithium', status: 'submitted',
      period: { from: '2026-11-23', to: '2026-12-19' }, visitDate: '2026-12-18', procuredVolume: 19.2, stockOnHand: 19.2,
      summary: 'Second visit. 0.7 t added since the last report; assay pending for the new lot. The administrator attached the off-taker letter.',
      issuesFound: null, author: P.analyst, contributors: [P.analyst, P.admin], submittedOn: '2026-12-20', publishedOn: null, publishedBy: null,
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
    { id: 'rec-1', txId: 'tx-alpha-sesame', title: 'Contract a second supplier for the remaining 15 t', detail: 'Both delayed suppliers are in the same district; add one outside Kano to reduce concentration.', priority: 'high', responsible: 'investee', status: 'open', recordedBy: P.analyst, recordedOn: '2026-11-28' },
    { id: 'rec-2', txId: 'tx-alpha-sesame', title: 'Weekly stock counts until procurement completes', detail: 'Send a signed stock count every Friday until 100 t is reached.', priority: 'medium', responsible: 'investee', status: 'open', recordedBy: P.analyst, recordedOn: '2026-11-28' },
    { id: 'rec-3', txId: 'tx-horizon-soybeans', title: 'Insure stock in store against fire and theft', detail: 'Policy should name the investor as loss payee.', priority: 'medium', responsible: 'investee', status: 'done', recordedBy: P.analyst, recordedOn: '2026-10-30' },
    { id: 'rec-4', txId: 'tx-meridian-lithium', title: 'Agree a price source for lithium valuation', detail: 'The monthly series lags; agree a second source with the investor.', priority: 'low', responsible: 'prudent', status: 'open', recordedBy: P.analyst, recordedOn: '2026-12-16' },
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

/**
 * The book lives in ONE file that all three portals share, so a report the administrator publishes
 * is on the investor's screen at the next page load (each portal is its own server process, and an
 * in-memory copy each would never meet). Reloaded when the file changes; written after every
 * successful action. Delete the file — or set PORTAL_DEMO_BOOK elsewhere — to start over.
 */
export function demoBookPath(): string {
  return process.env.PORTAL_DEMO_BOOK ?? join(tmpdir(), 'ark-prudent-demo-book.json');
}

let cached: { mtimeMs: number; store: Store } | undefined;

function store(): Store {
  const path = demoBookPath();
  try {
    const { mtimeMs } = statSync(path);
    if (!cached || cached.mtimeMs !== mtimeMs) cached = { mtimeMs, store: JSON.parse(readFileSync(path, 'utf8')) as Store };
    return cached.store;
  } catch {
    const fresh = seed();
    save(fresh);
    return fresh;
  }
}

function save(s: Store) {
  const path = demoBookPath();
  // Write then rename, so a portal reading at the same moment never sees half a file.
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, path);
  cached = { mtimeMs: statSync(path).mtimeMs, store: s };
}

/** The sample people a reviewer can sign in as, per organisation type. */
export function demoPersonas(type: OrganizationType): { key: string; name: string; email: string; organization: string; role: string }[] {
  const s = store();
  return s.people
    .filter((p) => p.status === 'active' && s.orgs.find((o) => o.id === p.organizationId)?.type === type && p.email.endsWith('@demo.arkprudent.app'))
    .map((p) => ({ key: p.key, name: p.name, email: p.email, organization: s.orgs.find((o) => o.id === p.organizationId)!.name, role: p.role }));
}

export function demoViewer(key: string): Viewer | undefined {
  const s = store();
  const p = s.people.find((x) => x.key === key && x.status === 'active');
  const org = p && s.orgs.find((o) => o.id === p.organizationId);
  if (!p || !org) return undefined;
  return { userId: p.id, name: p.name, organizationId: org.id, type: org.type, role: p.role };
}

export function demoOrganization(id: string): OrganizationView | undefined {
  return store().orgs.find((o) => o.id === id);
}

// ── derived views ────────────────────────────────────────────────────────────────────────────────

function repaid(s: Store, txId: string): Kobo {
  return s.repayments
    .filter((r) => r.txId === txId)
    .reduce((sum, r) => (r.kind === 'repayment' ? add(sum, r.amount) : sub(sum, r.amount)), '0');
}

function currentPublished(s: Store, txId: string): Report | undefined {
  return s.reports
    .filter((r) => r.txId === txId && r.status === 'published')
    .sort((a, b) => (b.publishedOn ?? '').localeCompare(a.publishedOn ?? ''))[0];
}

function txRef(s: Store, txId: string) {
  const t = s.txs.find((x) => x.id === txId)!;
  return { id: t.id, reference: t.reference, commodity: t.commodity, investee: s.orgs.find((o) => o.id === t.investeeId)!.name };
}

function summary(s: Store, t: Tx): TransactionSummary {
  const paid = repaid(s, t.id);
  const org = (id: string) => ({ id, name: s.orgs.find((o) => o.id === id)!.name });
  return {
    id: t.id,
    reference: t.reference,
    commodity: t.commodity,
    investee: org(t.investeeId),
    investor: org(t.investorId),
    currency: 'NGN',
    capitalDeployed: t.capital,
    principalRepaid: paid,
    outstandingPrincipal: sub(t.capital, paid),
    startDate: t.start,
    maturityDate: t.maturity,
    status: t.closed ? 'closed' : 'active',
    openAlerts: s.alerts.filter((a) => a.txId === t.id && a.status !== 'resolved').length,
  };
}

function shortfallPct(t: Tx, procured: number): number {
  return Math.max(0, Math.round(((t.expectedVolume - procured) / t.expectedVolume) * 1000) / 10);
}

function milestoneView(s: Store, m: Milestone): MilestoneView {
  const t = s.txs.find((x) => x.id === m.txId)!;
  let progress: number;
  let progressLabel: string;
  let targetLabel: string;
  if (m.kind === 'procurement_volume') {
    progress = currentPublished(s, t.id)?.procuredVolume ?? 0;
    progressLabel = `${progress} t verified`;
    targetLabel = `${m.target} t`;
  } else if (m.kind === 'principal_repayment') {
    progress = Number(BigInt(repaid(s, t.id)) / 100n);
    progressLabel = `₦${progress.toLocaleString('en-NG')} repaid`;
    targetLabel = `₦${m.target.toLocaleString('en-NG')}`;
  } else {
    progress = m.confirmed ? 1 : 0;
    progressLabel = m.confirmed ? `Confirmed by Prudent on ${m.confirmed}` : 'Awaiting Prudent’s confirmation';
    targetLabel = 'Confirmed by Prudent';
  }
  const achieved = progress >= m.target;
  const daysToDue = days(DEMO_TODAY, m.dueDate);
  return {
    id: m.id,
    transaction: { id: t.id, reference: t.reference },
    kind: m.kind,
    title: m.title,
    dueDate: m.dueDate,
    target: targetLabel,
    progress: progressLabel,
    progressPct: Math.min(100, Math.round((progress / m.target) * 100)),
    status: achieved ? 'achieved' : daysToDue < 0 ? 'overdue' : 'upcoming',
    daysToDue,
  };
}

// ── access ───────────────────────────────────────────────────────────────────────────────────────

const isPrudent = (v: Viewer) => v.type === 'prudent';
const canSee = (s: Store, v: Viewer, txId: string) => {
  if (isPrudent(v)) return true;
  const t = s.txs.find((x) => x.id === txId);
  return !!t && (t.investorId === v.organizationId || t.investeeId === v.organizationId);
};
/** Investors and investees see published and superseded reports only (ADR-026). */
const reportVisible = (v: Viewer, r: Report) => isPrudent(v) || r.status === 'published' || r.status === 'superseded';

function refuse(error: string): ActionResult {
  return { ok: false, error };
}

/** `internal`: Prudent's own working steps (drafts, submissions, returns), never shown to the parties. */
function log(s: Store, v: Viewer, text: string, txId: string | null, internal = false) {
  s.activity.push({ id: `a${++s.seq}`, on: DEMO_TODAY, actor: v.name, text, txId, transaction: null, internal });
}

function parseNaira(input: string): Kobo | undefined {
  const clean = input.replace(/[₦,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, frac = ''] = clean.split('.');
  return (BigInt(whole!) * 100n + BigInt(frac.padEnd(2, '0'))).toString();
}

/** Publishing re-evaluates the shortfall rule in the same step, as the API does (ADR-027). */
function evaluateShortfall(s: Store, report: Report) {
  const t = s.txs.find((x) => x.id === report.txId)!;
  const pct = shortfallPct(t, report.procuredVolume);
  const open = s.alerts.find((a) => a.txId === t.id && a.rule === 'procurement_shortfall' && a.status !== 'resolved');
  const detail = `${report.procuredVolume} t procured of ${t.expectedVolume} t agreed — ${pct} % short against a ${t.thresholdPct} % threshold.`;
  if (pct > t.thresholdPct) {
    if (open) open.observations.push({ on: DEMO_TODAY, detail, report: report.reference });
    else {
      s.alerts.push({
        id: `al-${++s.seq}`, txId: t.id, rule: 'procurement_shortfall', title: `Procurement ${pct} % below the agreed volume`, severity: 'high', status: 'open', raisedOn: DEMO_TODAY,
        observations: [{ on: DEMO_TODAY, detail, report: report.reference }], acknowledged: null, resolved: null,
      });
      s.activity.push({ id: `a${++s.seq}`, on: DEMO_TODAY, actor: 'System', text: `Raised alert: procurement ${pct} % below the agreed volume`, txId: t.id, transaction: null });
    }
  } else if (open) {
    open.observations.push({ on: DEMO_TODAY, detail: `${detail} Now within the threshold.`, report: report.reference });
  }
}

const ACTIONS = [
  'submitReport', 'returnReport', 'publishReport', 'createReport', 'acknowledgeAlert', 'resolveAlert',
  'recordRepayment', 'addRecommendation', 'completeRecommendation', 'updateContact',
] as const satisfies readonly (keyof PortalData)[];

/** The book as one person sees it. Every action that succeeds is written back to the shared file. */
export function demoData(v: Viewer): PortalData {
  const s = store();
  const original = book(s, v);
  const data = { ...original };
  for (const name of ACTIONS) {
    (data as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const result = await (original[name] as (...a: unknown[]) => Promise<ActionResult>).call(original, ...args);
      if (result.ok) save(s);
      return result;
    };
  }
  return data;
}

// The sample book implements the same async PortalData interface the API-backed source will, so
// its methods are async with nothing to await.
/* eslint-disable @typescript-eslint/require-await */
function book(s: Store, v: Viewer): PortalData {
  const visibleTxs = () => s.txs.filter((t) => canSee(s, v, t.id));
  const reportView = (r: Report): ReportView => ({ ...r, transaction: txRef(s, r.txId) });

  return {
    async portfolio() {
      const list = visibleTxs().filter((t) => !t.closed).map((t) => summary(s, t));
      return {
        transactionCount: list.length,
        capitalDeployed: add(...list.map((t) => t.capitalDeployed)),
        principalRepaid: add(...list.map((t) => t.principalRepaid)),
        outstandingPrincipal: add(...list.map((t) => t.outstandingPrincipal)),
        currency: 'NGN',
      };
    },
    async transactions() {
      return visibleTxs().map((t) => summary(s, t));
    },
    async transaction(id) {
      const t = s.txs.find((x) => x.id === id);
      if (!t || !canSee(s, v, id)) return undefined;
      const pub = currentPublished(s, id);
      return {
        ...summary(s, t),
        agreementReference: t.agreement,
        expectedVolume: t.expectedVolume,
        unit: 'tonne',
        procurementPrice: t.procurementPrice,
        projectedSalePrice: t.projectedSalePrice,
        shortfallThresholdPct: t.thresholdPct,
        verified: pub
          ? { report: { id: pub.id, reference: pub.reference, publishedOn: pub.publishedOn! }, procuredVolume: pub.procuredVolume, stockOnHand: pub.stockOnHand, procurementShortfallPct: shortfallPct(t, pub.procuredVolume) }
          : null,
        repayments: s.repayments.filter((r) => r.txId === id).sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)),
        closed: t.closed,
      } satisfies TransactionDetail;
    },
    async reports(filter = {}) {
      return s.reports
        .filter((r) => canSee(s, v, r.txId) && reportVisible(v, r))
        .filter((r) => !filter.status || r.status === filter.status)
        .filter((r) => !filter.transactionId || r.txId === filter.transactionId)
        .sort((a, b) => b.reference.localeCompare(a.reference))
        .map(reportView);
    },
    async report(id) {
      const r = s.reports.find((x) => x.id === id);
      return r && canSee(s, v, r.txId) && reportVisible(v, r) ? reportView(r) : undefined;
    },
    async alerts(filter = {}) {
      return s.alerts
        .filter((a) => canSee(s, v, a.txId))
        .filter((a) => !filter.status || a.status === filter.status)
        .filter((a) => !filter.transactionId || a.txId === filter.transactionId)
        .sort((a, b) => b.raisedOn.localeCompare(a.raisedOn))
        .map((a) => ({ ...a, transaction: txRef(s, a.txId) }));
    },
    async alert(id) {
      const a = s.alerts.find((x) => x.id === id);
      return a && canSee(s, v, a.txId) ? { ...a, transaction: txRef(s, a.txId) } : undefined;
    },
    async recommendations(filter = {}) {
      return s.recommendations
        .filter((r) => canSee(s, v, r.txId))
        .filter((r) => !filter.transactionId || r.txId === filter.transactionId)
        .sort((a, b) => (a.status === b.status ? b.recordedOn.localeCompare(a.recordedOn) : a.status === 'open' ? -1 : 1))
        .map((r) => ({ ...r, transaction: { id: r.txId, reference: txRef(s, r.txId).reference } }));
    },
    async milestones(filter = {}) {
      return s.milestones
        .filter((m) => canSee(s, v, m.txId))
        .filter((m) => !filter.transactionId || m.txId === filter.transactionId)
        .map((m) => milestoneView(s, m))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    },
    async market(transactionId) {
      const m = s.market.find((x) => x.txId === transactionId);
      if (!m || !canSee(s, v, transactionId)) return undefined;
      const t = s.txs.find((x) => x.id === transactionId)!;
      const stock = currentPublished(s, t.id)?.stockOnHand ?? 0;
      const stockValue = naira((Number(m.pricePerTonne) / 100) * stock);
      const outstanding = sub(t.capital, repaid(s, t.id));
      const coverPct = BigInt(outstanding) > 0n ? Math.round((Number(stockValue) / Number(outstanding)) * 100) : 0;
      return { ...m, stockValue, coverPct };
    },
    async activity(filter = {}) {
      return s.activity
        .filter((a) => (a.txId ? canSee(s, v, a.txId) : isPrudent(v)) && (isPrudent(v) || !a.internal))
        .filter((a) => !filter.transactionId || a.txId === filter.transactionId)
        .slice()
        .reverse()
        .slice(0, filter.limit ?? 50)
        .map(({ internal: _internal, txId: _txId, ...a }) => ({ ...a, transaction: _txId ? txRef(s, _txId).reference : null }));
    },
    async organizations(filter = {}) {
      const all = isPrudent(v) ? s.orgs : s.orgs.filter((o) => o.id === v.organizationId);
      return all.filter((o) => !filter.type || o.type === filter.type);
    },
    async organization(id) {
      return isPrudent(v) || id === v.organizationId ? s.orgs.find((o) => o.id === id) : undefined;
    },
    async people(organizationId) {
      if (!isPrudent(v) && organizationId !== v.organizationId) return [];
      return s.people.filter((p) => p.organizationId === organizationId);
    },

    // ── actions: the same refusals, with the same codes, as the API ──────────────────────────────
    async submitReport(id) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (v.role === 'prudent_verifier') return refuse('forbidden');
      if (r.status !== 'draft') return refuse('report_not_draft');
      r.status = 'submitted';
      r.submittedOn = DEMO_TODAY;
      r.returnRemarks = null;
      if (!r.contributors.includes(v.name)) r.contributors.push(v.name);
      log(s, v, `Submitted ${r.reference} for verification`, r.txId, true);
      return { ok: true, notice: 'report_submitted' };
    },
    async returnReport(id, remarks) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (v.role === 'prudent_analyst') return refuse('forbidden');
      if (r.status !== 'submitted') return refuse('report_not_submitted');
      if (r.contributors.includes(v.name)) return refuse('maker_checker_required');
      if (!remarks.trim()) return refuse('remarks_required');
      r.status = 'draft';
      r.returnRemarks = remarks.trim();
      log(s, v, `Returned ${r.reference} to draft: ${remarks.trim()}`, r.txId, true);
      return { ok: true, notice: 'report_returned' };
    },
    async publishReport(id, issuesFound) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (v.role === 'prudent_analyst') return refuse('forbidden');
      if (r.status !== 'submitted') return refuse('report_not_submitted');
      if (r.contributors.includes(v.name)) return refuse('maker_checker_required');
      r.status = 'published';
      r.issuesFound = issuesFound;
      r.publishedOn = DEMO_TODAY;
      r.publishedBy = v.name;
      log(s, v, `Published ${r.reference}${issuesFound ? ' — issues found' : ''}`, r.txId);
      evaluateShortfall(s, r);
      return { ok: true, notice: 'report_published' };
    },
    async createReport(input) {
      const t = s.txs.find((x) => x.id === input.transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (v.role === 'prudent_verifier') return refuse('forbidden');
      if (t.closed) return refuse('transaction_closed');
      if (!input.summary.trim() || !input.visitDate) return refuse('missing_fields');
      if (!(input.procuredVolume >= 0) || !(input.stockOnHand >= 0)) return refuse('invalid_volume');
      const n = s.reports.length + 1;
      const report: Report = {
        id: `rep-${String(++s.seq).padStart(4, '0')}`, reference: `PMR-2026-${String(n).padStart(4, '0')}`, revision: 1, txId: t.id, status: 'draft',
        period: { from: currentPublished(s, t.id)?.period.to ?? t.start, to: input.visitDate }, visitDate: input.visitDate,
        procuredVolume: input.procuredVolume, stockOnHand: input.stockOnHand, summary: input.summary.trim(), issuesFound: null,
        author: v.name, contributors: [v.name], submittedOn: null, publishedOn: null, publishedBy: null, returnRemarks: null, supersedes: null, amendmentReason: null, evidence: [],
      };
      s.reports.push(report);
      log(s, v, `Drafted ${report.reference}`, t.id, true);
      return { ok: true, notice: 'report_created', id: report.id };
    },
    async acknowledgeAlert(id, note) {
      const a = s.alerts.find((x) => x.id === id);
      if (!a || !isPrudent(v)) return refuse('not_found');
      if (a.status !== 'open') return refuse('alert_not_open');
      a.status = 'acknowledged';
      a.acknowledged = { by: v.name, on: DEMO_TODAY, note: note.trim() };
      log(s, v, `Acknowledged alert: ${a.title.toLowerCase()}`, a.txId);
      return { ok: true, notice: 'alert_acknowledged' };
    },
    async resolveAlert(id, note) {
      const a = s.alerts.find((x) => x.id === id);
      if (!a || !isPrudent(v)) return refuse('not_found');
      if (a.status === 'resolved') return refuse('alert_already_resolved');
      if (!note.trim()) return refuse('note_required');
      a.status = 'resolved';
      a.resolved = { by: v.name, on: DEMO_TODAY, note: note.trim() };
      log(s, v, `Resolved alert: ${a.title.toLowerCase()}`, a.txId);
      return { ok: true, notice: 'alert_resolved' };
    },
    async recordRepayment(transactionId, input) {
      const t = s.txs.find((x) => x.id === transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (v.role !== 'prudent_admin') return refuse('forbidden');
      if (t.closed) return refuse('transaction_closed');
      const amount = parseNaira(input.amountNaira);
      if (!amount || BigInt(amount) <= 0n) return refuse('invalid_amount');
      if (!input.reference.trim() || !input.receivedOn) return refuse('missing_fields');
      if (s.repayments.some((r) => r.txId === t.id && r.reference === input.reference.trim())) return refuse('duplicate_reference');
      if (BigInt(amount) > BigInt(sub(t.capital, repaid(s, t.id)))) return refuse('repayment_exceeds_outstanding');
      s.repayments.push({ id: `rp-${++s.seq}`, txId: t.id, reference: input.reference.trim(), amount, receivedOn: input.receivedOn, kind: 'repayment', reverses: null, reversedBy: null, recordedBy: v.name });
      log(s, v, `Recorded repayment ${input.reference.trim()}: ₦${(Number(amount) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`, t.id);
      return { ok: true, notice: 'repayment_recorded' };
    },
    async addRecommendation(transactionId, input) {
      const t = s.txs.find((x) => x.id === transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (!input.title.trim()) return refuse('missing_fields');
      s.recommendations.push({ id: `rec-${++s.seq}`, txId: t.id, title: input.title.trim(), detail: input.detail.trim(), priority: input.priority, responsible: input.responsible, status: 'open', recordedBy: v.name, recordedOn: DEMO_TODAY });
      log(s, v, `Recorded recommendation: ${input.title.trim()}`, t.id);
      return { ok: true, notice: 'recommendation_added' };
    },
    async completeRecommendation(id) {
      const r = s.recommendations.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (r.status === 'done') return refuse('already_done');
      r.status = 'done';
      log(s, v, `Marked done: ${r.title}`, r.txId);
      return { ok: true, notice: 'recommendation_done' };
    },
    async updateContact(input) {
      const org = s.orgs.find((o) => o.id === v.organizationId)!;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim())) return refuse('invalid_email');
      if (!input.phone.trim() || !input.address.trim()) return refuse('missing_fields');
      org.contact = { email: input.email.trim(), phone: input.phone.trim(), address: input.address.trim() };
      log(s, v, `${org.name} updated its contact details`, null);
      return { ok: true, notice: 'contact_saved' };
    },
  };
}

export type { AlertStatus, ReportStatus };
/* eslint-enable @typescript-eslint/require-await */
