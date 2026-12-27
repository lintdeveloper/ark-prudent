import { allPages, type createPrudentApi, PrudentApiError } from '@ark-prudent/api-client';
import {
  type CreateInvitationRequest,
  ERROR_CODES,
  type ErrorCode,
  type Finding as MonitoringReportFinding,
  MAX_PER_PAGE,
  type Transaction,
} from '@ark-prudent/contracts';
import type {
  ActionResult,
  ActivityView,
  FindingView,
  PortalData,
  ReportContentInput,
  ReportLink,
  Viewer,
} from '../types.js';
import {
  accessGrantView,
  activityView,
  alertView,
  amendmentView,
  invitationView,
  auditEntryView,
  auditVerificationView,
  marketExposureView,
  observationView,
  seriesView,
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

/**
 * A milestone write's refusal. The API checks a due date against the transaction's term, a repayment
 * target against the capital and a cited report against the transaction as field errors
 * (`validation_failed`); each becomes a code the form can explain, rather than "some fields".
 */
export function milestoneRefusal(error: unknown): ActionResult {
  if (error instanceof PrudentApiError && error.code === 'validation_failed') {
    // The domain's rules are `invalid_value` on a named field; a bad format or length has its own code.
    const ruled = new Set(
      (error.error?.fields ?? []).filter((f) => f.code === 'invalid_value').map((f) => f.field),
    );
    if (ruled.has('dueDate')) return { ok: false, error: 'due_outside_term' };
    if (ruled.has('targetAmount')) return { ok: false, error: 'target_above_capital' };
    if (ruled.has('reportId')) return { ok: false, error: 'report_not_citable' };
    // The aggregate's "Nothing would change." (milestone.aggregate.ts, revise).
    if (ruled.has('title')) return { ok: false, error: 'nothing_changed' };
  }
  return refusal(error);
}

/**
 * A transaction write refused by a rule on a named field. The API's message names the specific
 * record in the way (a milestone, a repayment, a report period), but only a CODE travels back to the
 * page, so each field maps to a message that says what kind of thing to look for.
 */
export function transactionRefusal(error: unknown): ActionResult {
  if (error instanceof PrudentApiError && error.code === 'validation_failed') {
    const ruled = new Set(
      (error.error?.fields ?? []).filter((f) => f.code === 'invalid_value').map((f) => f.field),
    );
    if (ruled.has('changes')) return { ok: false, error: 'nothing_changed' };
    if (ruled.has('maturityDate')) return { ok: false, error: 'maturity_before_start' };
    if (ruled.has('changes.maturityDate')) return { ok: false, error: 'maturity_conflict' };
    if (ruled.has('changes.startDate')) return { ok: false, error: 'start_conflict' };
    if (ruled.has('changes.capitalDeployed')) return { ok: false, error: 'capital_conflict' };
  }
  return refusal(error);
}

/**
 * An organisation or membership write refused by a rule on a named field (ADR-031, ADR-032). Only a
 * code reaches the page, so each field maps to a message that says what to fix.
 */
export function organizationRefusal(error: unknown): ActionResult {
  if (error instanceof PrudentApiError && error.code === 'validation_failed') {
    const fields = error.error?.fields ?? [];
    const ruled = new Set(fields.filter((f) => f.code === 'invalid_value').map((f) => f.field));
    if (ruled.has('name')) return { ok: false, error: 'name_taken' };
    if (ruled.has('registrationType') || ruled.has('registrationNumber'))
      return { ok: false, error: 'registration_invalid' };
    // The aggregate's "Nothing would change." (organization.aggregate.ts, update).
    if (ruled.has('reason')) return { ok: false, error: 'nothing_changed' };
    if (ruled.has('role')) return { ok: false, error: 'role_not_for_organization' };
    // A malformed registration number or phone is a schema refusal on that field.
    const named = new Set(fields.map((f) => f.field));
    if (named.has('registrationNumber') || named.has('registrationType'))
      return { ok: false, error: 'registration_invalid' };
    if (named.has('contact.phone')) return { ok: false, error: 'invalid_phone' };
    if (named.has('contact.email') || named.has('email')) return { ok: false, error: 'invalid_email' };
  }
  return refusal(error);
}

/** A read of something the viewer cannot see, or that is not there, is `undefined`: the page shows not-found. */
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

  /** Another revision, from those already read or else from the API; null when it is not visible. */
  const linkTo = async (
    id: string | null,
    known: ReadonlyMap<string, ReportLink> = new Map(),
  ): Promise<ReportLink | null> => {
    if (!id) return null;
    const hit = known.get(id);
    if (hit) return hit;
    const r = await orMissing(api.reports.get(id));
    return r ? { id: r.id, reference: r.reference, revision: r.revision } : null;
  };
  const links = async (
    r: { supersedesReportId: string | null; supersededByReportId: string | null },
    known?: ReadonlyMap<string, ReportLink>,
  ) => ({
    supersedes: await linkTo(r.supersedesReportId, known),
    supersededBy: await linkTo(r.supersededByReportId, known),
  });

  /** The API's report content from what the form gave. */
  const content = (input: ReportContentInput) => ({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    visitDates: input.visitDates,
    siteLocation: input.siteLocation,
    summary: input.summary,
    verifiedVolume: input.verifiedVolume,
  });

  /** A finding as the API takes it: absent optional fields left out rather than sent as null. */
  const findingBody = (f: FindingView) => ({
    category: f.category,
    severity: f.severity,
    note: f.note,
    ...(f.declaredQuantity !== null ? { declaredQuantity: f.declaredQuantity } : {}),
    ...(f.verifiedQuantity !== null ? { verifiedQuantity: f.verifiedQuantity } : {}),
    ...(f.unit !== null ? { unit: f.unit } : {}),
    ...(f.condition !== null ? { condition: f.condition } : {}),
  });
  const sameFinding = (a: FindingView, b: FindingView) =>
    JSON.stringify(findingBody(a)) === JSON.stringify(findingBody(b));
  const asFinding = (f: MonitoringReportFinding): FindingView => ({
    category: f.category,
    severity: f.severity,
    note: f.note,
    declaredQuantity: f.declaredQuantity ?? null,
    verifiedQuantity: f.verifiedQuantity ?? null,
    unit: f.unit ?? null,
    condition: f.condition ?? null,
  });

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
      const known = new Map(
        list.map((r) => [r.id, { id: r.id, reference: r.reference, revision: r.revision }]),
      );
      return Promise.all(
        list.map(async (r) => reportView(r, await ref(r.transactionId), await links(r, known))),
      );
    },
    async report(id) {
      const r = await orMissing(api.reports.get(id));
      if (!r) return undefined;
      return reportView(r, await ref(r.transactionId), await links(r));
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
        list
          .filter((r) => !filter.alertId || r.alertId === filter.alertId)
          .map(async (r) => recommendationView(r, (await ref(r.transactionId)).reference)),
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
    async milestone(id) {
      const m = await orMissing(api.milestones.get(id));
      return m ? milestoneView(m) : undefined;
    },
    async setMilestone(transactionId, input) {
      const common = {
        title: input.title,
        dueDate: input.dueDate,
        ...(input.description ? { description: input.description } : {}),
      };
      const body =
        input.kind === 'procurement'
          ? { kind: 'procurement' as const, ...common, targetVolume: input.targetVolume! }
          : input.kind === 'repayment'
            ? { kind: 'repayment' as const, ...common, targetAmount: input.targetAmount! }
            : { kind: 'activity' as const, ...common };
      return api.milestones
        .set(transactionId, body)
        .then((m) => ({ ok: true as const, notice: 'milestone_set', id: m.id }), milestoneRefusal);
    },
    async reviseMilestone(id, input) {
      return api.milestones
        .revise(id, input)
        .then(() => ({ ok: true as const, notice: 'milestone_revised' }), milestoneRefusal);
    },
    async confirmMilestone(id, reportId, note) {
      return api.milestones
        .achieve(id, { reportId, ...(note ? { note } : {}) })
        .then(() => ({ ok: true as const, notice: 'milestone_confirmed' }), milestoneRefusal);
    },
    async cancelMilestone(id, reason) {
      return api.milestones
        .cancel(id, reason)
        .then(() => ({ ok: true as const, notice: 'milestone_cancelled' }), milestoneRefusal);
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
      // to this visit.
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
    async updateReport(id, input, expected) {
      return api.reports
        .update(id, { ...content(input), expectedUpdatedAt: expected })
        .then(() => ({ ok: true as const, notice: 'report_updated' }), refusal);
    },
    async amendReport(previousId, input) {
      const previous = await orMissing(api.reports.get(previousId));
      if (!previous) return { ok: false, error: 'not_found' };
      return api.reports
        .draft(previous.transactionId, {
          ...content(input),
          // The correction starts from what was published; the author edits findings on the draft.
          findings: previous.findings.map((f) => findingBody(asFinding(f))),
          supersedesReportId: previous.id,
          amendmentReason: input.amendmentReason,
        })
        .then((r) => ({ ok: true as const, notice: 'report_amendment_created', id: r.id }), refusal);
    },
    async addFinding(reportId, finding) {
      const r = await orMissing(api.reports.get(reportId));
      if (!r) return { ok: false, error: 'not_found' };
      return api.reports
        .update(reportId, {
          findings: [...r.findings.map((f) => findingBody(asFinding(f))), findingBody(finding)],
          // Refused if someone changed the report since the read above, so their edit is not lost.
          expectedUpdatedAt: r.updatedAt,
        })
        .then(() => ({ ok: true as const, notice: 'finding_added' }), refusal);
    },
    async removeFinding(reportId, index, expected) {
      const r = await orMissing(api.reports.get(reportId));
      if (!r) return { ok: false, error: 'not_found' };
      const current = r.findings.map(asFinding);
      const at = current[index];
      if (!at || !sameFinding(at, expected)) return { ok: false, error: 'stale_form' };
      return api.reports
        .update(reportId, {
          findings: current.filter((_, i) => i !== index).map(findingBody),
          expectedUpdatedAt: r.updatedAt,
        })
        .then(() => ({ ok: true as const, notice: 'finding_removed' }), refusal);
    },
    async attachEvidence(reportId, file, kind) {
      return api.reports
        .attachEvidence(reportId, file, file.name, { kind })
        .then(() => ({ ok: true as const, notice: 'evidence_attached' }), refusal);
    },
    async evidenceContent(reportId, evidenceId) {
      return orMissing(api.reports.evidenceContent(reportId, evidenceId));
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
    async marketExposure() {
      return marketExposureView(await api.exposure.market());
    },
    async marketSeries() {
      return (await api.market.series()).map(seriesView);
    },
    async observations(code, range = {}) {
      const list = await orMissing(api.market.observations(code, range));
      return list?.map(observationView);
    },
    async audit(query = {}) {
      const page = await api.audit.list({
        ...(query.type ? { type: query.type } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
        perPage: MAX_PER_PAGE,
      });
      return { items: page.items.map(auditEntryView), nextCursor: page.nextCursor };
    },
    async verifyAudit() {
      return auditVerificationView(await api.audit.verify());
    },
    async exportAudit() {
      return orMissing(api.audit.export());
    },
    async accessGrants(transactionId) {
      const grants = await collect((cursor) =>
        api.transactions.accessGrants(transactionId, { perPage: MAX_PER_PAGE, cursor }),
      );
      return grants.map(accessGrantView);
    },
    async amendments(transactionId) {
      const list = await collect((cursor) =>
        api.transactions.amendments(transactionId, { perPage: MAX_PER_PAGE, cursor }),
      );
      return list.map(amendmentView);
    },
    async invitations(filter = {}) {
      const list = await collect((cursor) =>
        api.invitations.list({
          ...(filter.status ? { status: filter.status } : {}),
          perPage: MAX_PER_PAGE,
          cursor,
        }),
      );
      return list.map(invitationView);
    },
    async createOrganization(input) {
      return api.organizations
        .create(input)
        .then((o) => ({ ok: true as const, notice: 'organization_recorded', id: o.id }), organizationRefusal);
    },
    async updateOrganization(id, change) {
      return api.organizations
        .update(id, change)
        .then(() => ({ ok: true as const, notice: 'organization_updated' }), organizationRefusal);
    },
    async verifyOrganization(id, reference) {
      return api.organizations
        .verify(id, reference)
        .then(() => ({ ok: true as const, notice: 'organization_verified' }), organizationRefusal);
    },
    async setOrganizationStatus(id, to, reason) {
      const call = {
        suspend: api.organizations.suspend,
        reactivate: api.organizations.reactivate,
        archive: api.organizations.archive,
      }[to];
      const notice = {
        suspend: 'organization_suspended',
        reactivate: 'organization_reactivated',
        archive: 'organization_archived_now',
      }[to];
      return call(id, reason).then(() => ({ ok: true as const, notice }), organizationRefusal);
    },
    async invite(input) {
      return api.invitations
        .create({
          email: input.email,
          displayName: input.name,
          organizationId: input.organizationId,
          role: input.role as CreateInvitationRequest['role'],
        })
        .then(() => ({ ok: true as const, notice: 'invitation_sent' }), organizationRefusal);
    },
    async resendInvitation(id) {
      return api.invitations
        .resend(id)
        .then(() => ({ ok: true as const, notice: 'invitation_resent' }), refusal);
    },
    async revokeInvitation(id) {
      return api.invitations
        .revoke(id)
        .then(() => ({ ok: true as const, notice: 'invitation_revoked' }), refusal);
    },
    async changeRole(membershipId, role, reason) {
      return api.memberships
        .changeRole(membershipId, { role: role as CreateInvitationRequest['role'], reason })
        .then(() => ({ ok: true as const, notice: 'role_changed' }), organizationRefusal);
    },
    async setMembershipStatus(membershipId, to, reason) {
      const call = {
        suspend: api.memberships.suspend,
        reactivate: api.memberships.reactivate,
        end: api.memberships.end,
      }[to];
      const notice = {
        suspend: 'membership_suspended',
        reactivate: 'membership_reactivated',
        end: 'membership_ended_now',
      }[to];
      return call(membershipId, reason).then(() => ({ ok: true as const, notice }), organizationRefusal);
    },
    async createTransaction(input) {
      return api.transactions
        .create({ ...input, currency: 'NGN' })
        .then((t) => ({ ok: true as const, notice: 'transaction_opened', id: t.id }), transactionRefusal);
    },
    async amendTransaction(id, input) {
      return api.transactions.amend(id, input).then(
        () => ({
          ok: true as const,
          notice: input.kind === 'correction' ? 'transaction_corrected' : 'transaction_amended',
        }),
        transactionRefusal,
      );
    },
    async closeTransaction(id, reason) {
      return api.transactions
        .close(id, { reason })
        .then(() => ({ ok: true as const, notice: 'transaction_closed' }), refusal);
    },
    async reverseRepayment(transactionId, repaymentId, input) {
      // A replay (same reference) answers as the first reversal did.
      return api.transactions.repayments
        .reverse(transactionId, repaymentId, input)
        .then(() => ({ ok: true as const, notice: 'repayment_reversed' }), refusal);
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
          ...(input.alertId ? { alertId: input.alertId } : {}),
        })
        .then(() => ({ ok: true as const, notice: 'recommendation_added' }), refusal);
    },
    async raiseAlert(transactionId, input) {
      return api.alerts
        .raise(transactionId, input)
        .then((a) => ({ ok: true as const, notice: 'alert_raised', id: a.id }), refusal);
    },
    async runAlertRules() {
      return api.alerts.evaluate().then(() => ({ ok: true as const, notice: 'alert_rules_run' }), refusal);
    },
    async withdrawRecommendation(id, reason) {
      return api.recommendations
        .withdraw(id, reason)
        .then(() => ({ ok: true as const, notice: 'recommendation_withdrawn' }), refusal);
    },
    async respondToRecommendation(id, response) {
      return api.recommendations
        .respond(id, response)
        .then(() => ({ ok: true as const, notice: 'recommendation_answered' }), refusal);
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
    async notificationPreferences() {
      return api.notifications.get();
    },
    async updateNotificationPreferences(input) {
      return api.notifications
        .update({ alertEmails: input.alertEmails })
        .then(
          (p) => ({ ok: true as const, notice: p.alertEmails ? 'alert_emails_on' : 'alert_emails_off' }),
          refusal,
        );
    },
  };
}
