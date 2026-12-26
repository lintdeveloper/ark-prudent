import type {
  ActivityView,
  AlertView,
  Kobo,
  MarketView,
  MilestoneView,
  OrganizationView,
  PersonView,
  RecommendationView,
  RepaymentView,
  ReportView,
} from '../types.js';

/**
 * The sample book, in memory. Capital, investors, investees, commodities, repayments and Alpha's
 * 100 t / 10 % threshold follow `packages/database/src/sample-data.ts` (and through it the
 * assessment); reports, alerts, milestones, prices and people beyond the seed are FICTIONAL, made up
 * so every screen has something to show. Actions change this store for the life of the server
 * process — restart it to start over.
 */

export const naira = (n: number): Kobo => BigInt(Math.round(n * 100)).toString();

export const add = (...xs: Kobo[]): Kobo => xs.reduce((a, b) => (BigInt(a) + BigInt(b)).toString(), '0');

export const sub = (a: Kobo, b: Kobo): Kobo => (BigInt(a) - BigInt(b)).toString();

export const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type Org = OrganizationView;

export type Person = PersonView & { key: string };

export type Tx = {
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

export type Repayment = RepaymentView & { txId: string };

export type Report = Omit<ReportView, 'transaction'> & { txId: string };

export type Alert = Omit<AlertView, 'transaction'> & { txId: string };

export type Recommendation = Omit<RecommendationView, 'transaction'> & { txId: string };

export type Milestone = {
  id: string;
  txId: string;
  kind: MilestoneView['kind'];
  title: string;
  dueDate: string;
  target: number;
  confirmed: string | null;
};

export type Market = Omit<MarketView, 'stockValue' | 'coverPct'> & { txId: string };

export type Activity = ActivityView & { txId: string | null; internal?: boolean };

export type Store = {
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
