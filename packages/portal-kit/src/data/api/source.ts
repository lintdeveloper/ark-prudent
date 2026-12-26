import { allPages, type createPrudentApi, PrudentApiError } from '@ark-prudent/api-client';
import { ERROR_CODES, type ErrorCode, MAX_PER_PAGE, type Transaction } from '@ark-prudent/contracts';
import type { ActionResult, ActivityView, PortalData, Viewer } from '../types.js';
import {
  activityView,
  alertView,
  marketView,
  milestoneView,
  needsAttention,
  organizationView,
  personView,
  recommendationView,
  reportView,
  transactionDetail,
  transactionSummary,
  type TxRef,
  txRef,
} from './map.js';

type PrudentApi = ReturnType<typeof createPrudentApi>;

const KNOWN = new Set<string>(ERROR_CODES);

/**
 * A refusal the page can explain: the API's own error code, when it is one the catalogue names.
 * Anything else (the API unreachable, a 500, a code this build does not know) is not a refusal the
 * person can act on, so it is thrown to the error page rather than dressed up as one.
 */
export function refusal(error: unknown): ActionResult {
  if (error instanceof PrudentApiError && error.code && KNOWN.has(error.code))
    return { ok: false, error: error.code as ErrorCode };
  throw error;
}

/** A read of something the viewer cannot see, or that is not there, is `undefined`, as in the sample book. */
async function orMissing<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof PrudentApiError && (error.status === 404 || error.status === 403)) return undefined;
    throw error;
  }
}

async function collect<T>(
  read: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null; perPage: number }>,
) {
  const out: T[] = [];
  for await (const item of allPages(read)) out.push(item);
  return out;
}

/**
 * The portals' pages, read from and acted on through the Prudent API as the signed-in person
 * (ADR-018). One instance per request: it remembers the transactions it has read, because reports
 * and alerts name their transaction's investee and commodity and the API sends only its id.
 *
 * Visibility is the API's: a party sees what its access grants and row-level security allow, and
 * nothing here filters on top of that, so the portal cannot show more than the API would.
 */
export function apiData(api: PrudentApi, viewer: Viewer): PortalData {
  const isPrudent = viewer.type === 'prudent';
  let txs: Promise<Map<string, Transaction>> | undefined;
  const transactions = () =>
    (txs ??= collect((cursor) => api.transactions.list({ perPage: MAX_PER_PAGE, cursor })).then(
      (list) => new Map(list.map((t) => [t.id, t])),
    ));

  /** A transaction this viewer can see, read once per request. */
  const tx = async (id: string): Promise<Transaction | undefined> => {
    const known = (await transactions()).get(id);
    return known ?? (await orMissing(api.transactions.get(id)));
  };
  const ref = async (id: string): Promise<TxRef> => {
    const t = await tx(id);
    // A transaction the API named but will not show is still named, never left blank.
    return t ? txRef(t) : { id, reference: id, commodity: '', investee: '' };
  };

  const openAlertCounts = async () => {
    const counts = new Map<string, number>();
    for (const status of ['open', 'acknowledged'] as const)
      for (const a of await collect((cursor) => api.alerts.list({ status, perPage: MAX_PER_PAGE, cursor })))
        if (needsAttention(a)) counts.set(a.transactionId, (counts.get(a.transactionId) ?? 0) + 1);
    return counts;
  };

  const supersededReference = async (id: string | null) =>
    id ? ((await orMissing(api.reports.get(id)))?.reference ?? null) : null;

  return {
    async portfolio() {
      const totals = isPrudent ? (await api.exposure.book()).totals : (await api.exposure.portfolio()).totals;
      return {
        transactionCount: totals.transactionCount,
        capitalDeployed: totals.capitalDeployed,
        principalRepaid: totals.principalRepaid,
        outstandingPrincipal: totals.outstandingPrincipal,
        currency: 'NGN',
      };
    },
    async transactions() {
      const [list, counts] = await Promise.all([transactions(), openAlertCounts()]);
      return [...list.values()].map((t) => transactionSummary(t, counts.get(t.id) ?? 0));
    },
    async transaction(id) {
      const t = await tx(id);
      if (!t) return undefined;
      const [alerts, repayments] = await Promise.all([
        collect((cursor) => api.alerts.forTransaction(id, { perPage: MAX_PER_PAGE, cursor })),
        collect((cursor) => api.transactions.repayments.list(id, { perPage: MAX_PER_PAGE, cursor })),
      ]);
      return transactionDetail(t, alerts.filter(needsAttention).length, repayments);
    },
    async reports(filter = {}) {
      const list = await collect((cursor) =>
        api.reports.list({
          ...(filter.status ? { status: filter.status } : {}),
          ...(filter.transactionId ? { transactionId: filter.transactionId } : {}),
          perPage: MAX_PER_PAGE,
          cursor,
        }),
      );
      const byId = new Map(list.map((r) => [r.id, r.reference]));
      return Promise.all(
        list.map(async (r) =>
          reportView(
            r,
            await ref(r.transactionId),
            r.supersedesReportId
              ? (byId.get(r.supersedesReportId) ?? (await supersededReference(r.supersedesReportId)))
              : null,
          ),
        ),
      );
    },
    async report(id) {
      const r = await orMissing(api.reports.get(id));
      if (!r) return undefined;
      return reportView(r, await ref(r.transactionId), await supersededReference(r.supersedesReportId));
    },
    async alerts(filter = {}) {
      const list = filter.transactionId
        ? (
            await collect((cursor) =>
              api.alerts.forTransaction(filter.transactionId!, { perPage: MAX_PER_PAGE, cursor }),
            )
          ).filter((a) => !filter.status || a.status === filter.status)
        : await collect((cursor) =>
            api.alerts.list({
              ...(filter.status ? { status: filter.status } : {}),
              perPage: MAX_PER_PAGE,
              cursor,
            }),
          );
      return Promise.all(list.map(async (a) => alertView(a, await ref(a.transactionId))));
    },
    async alert(id) {
      const a = await orMissing(api.alerts.get(id));
      return a ? alertView(a, await ref(a.transactionId)) : undefined;
    },
    async recommendations(filter = {}) {
      const list = await collect((cursor) =>
        api.recommendations.list({
          ...(filter.transactionId ? { transactionId: filter.transactionId } : {}),
          perPage: MAX_PER_PAGE,
          cursor,
        }),
      );
      return Promise.all(
        list.map(async (r) => recommendationView(r, (await ref(r.transactionId)).reference)),
      );
    },
    async milestones(filter = {}) {
      const list = filter.transactionId
        ? await collect((cursor) =>
            api.milestones.forTransaction(filter.transactionId!, { perPage: MAX_PER_PAGE, cursor }),
          )
        : await collect((cursor) => api.milestones.list({ perPage: MAX_PER_PAGE, cursor }));
      return list.map(milestoneView).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    },
    async market(transactionId) {
      const m = await orMissing(api.transactions.market(transactionId));
      return m ? marketView(m) : undefined;
    },
    async activity(filter = {}) {
      // The API keeps each transaction's history oldest first; the pages want the latest first, across
      // every transaction the viewer can see.
      const ids = filter.transactionId ? [filter.transactionId] : [...(await transactions()).keys()];
      const entries: (ActivityView & { at: string })[] = [];
      for (const id of ids) {
        const t = await tx(id);
        if (!t) continue;
        for (const e of await collect((cursor) =>
          api.transactions.activity(id, { perPage: MAX_PER_PAGE, cursor }),
        ))
          entries.push({ ...activityView(e, t.reference), at: e.at });
      }
      return entries
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, filter.limit ?? 50)
        .map(({ at: _at, ...view }) => view);
    },
    async organizations(filter = {}) {
      if (!isPrudent) {
        const own = await orMissing(api.organizations.get(viewer.organizationId));
        return own && (!filter.type || own.type === filter.type) ? [organizationView(own)] : [];
      }
      const list = await collect((cursor) =>
        api.organizations.list({
          ...(filter.type ? { type: filter.type } : {}),
          perPage: MAX_PER_PAGE,
          cursor,
        }),
      );
      return list.map(organizationView);
    },
    async organization(id) {
      const o = await orMissing(api.organizations.get(id));
      return o ? organizationView(o) : undefined;
    },
    async people(organizationId) {
      try {
        const list = await collect((cursor) =>
          api.organizations.memberships(organizationId, { perPage: MAX_PER_PAGE, cursor }),
        );
        return list.map((m) => personView(m, organizationId));
      } catch (error) {
        // Membership lists are an administrator's view: anyone else sees nobody, not an error page.
        if (error instanceof PrudentApiError && (error.status === 403 || error.status === 404)) return [];
        throw error;
      }
    },

    // ── actions: the API decides; a refusal comes back with its own code ──────────────────────────
    async submitReport(id) {
      return api.reports.submit(id).then(() => ({ ok: true as const, notice: 'report_submitted' }), refusal);
    },
    async returnReport(id, remarks) {
      return api.reports
        .return(id, { remarks })
        .then(() => ({ ok: true as const, notice: 'report_returned' }), refusal);
    },
    async publishReport(id, issuesFound) {
      return api.reports
        .publish(id, issuesFound)
        .then(() => ({ ok: true as const, notice: 'report_published' }), refusal);
    },
    async createReport(input) {
      // The period runs from the end of the last published report (or the start of the transaction)
      // to this visit, as the sample book draws it.
      const published = await collect((cursor) =>
        api.reports.list({
          transactionId: input.transactionId,
          status: 'published',
          perPage: MAX_PER_PAGE,
          cursor,
        }),
      );
      const t = await tx(input.transactionId);
      const lastEnd = published
        .map((r) => r.periodEnd)
        .sort()
        .pop();
      // From the end of the last published period; a visit dated before that end covers its own day
      // rather than reaching back to the start of the transaction over every earlier report.
      const start = lastEnd
        ? lastEnd <= input.visitDate
          ? lastEnd
          : input.visitDate
        : (t?.startDate ?? input.visitDate);
      return api.reports
        .draft(input.transactionId, {
          periodStart: start <= input.visitDate ? start : input.visitDate,
          periodEnd: input.visitDate,
          visitDates: [input.visitDate],
          siteLocation: input.siteLocation,
          summary: input.summary,
          verifiedVolume: String(input.verifiedVolume),
          findings: [],
        })
        .then((r) => ({ ok: true as const, notice: 'report_created', id: r.id }), refusal);
    },
    async acknowledgeAlert(id, note) {
      return api.alerts
        .acknowledge(id, note.trim() ? note.trim() : undefined)
        .then(() => ({ ok: true as const, notice: 'alert_acknowledged' }), refusal);
    },
    async resolveAlert(id, note) {
      return api.alerts
        .resolve(id, note)
        .then(() => ({ ok: true as const, notice: 'alert_resolved' }), refusal);
    },
    async recordRepayment(transactionId, input) {
      // A replay (same reference, amount and date) answers as the first recording did.
      return api.transactions.repayments
        .record(transactionId, input)
        .then(() => ({ ok: true as const, notice: 'repayment_recorded' }), refusal);
    },
    async addRecommendation(transactionId, input) {
      return api.recommendations
        .record(transactionId, {
          title: input.title,
          action: input.detail,
          priority: input.priority,
          responsibleParty: input.responsible,
          ...(input.dueDate ? { dueDate: input.dueDate } : {}),
        })
        .then(() => ({ ok: true as const, notice: 'recommendation_added' }), refusal);
    },
    async completeRecommendation(id, note) {
      return api.recommendations
        .complete(id, note)
        .then(() => ({ ok: true as const, notice: 'recommendation_done' }), refusal);
    },
    async updateContact(input) {
      return api.organizations
        .updateContact(viewer.organizationId, { email: input.email, phone: input.phone })
        .then(() => ({ ok: true as const, notice: 'contact_saved' }), refusal);
    },
  };
}
