import { createPrudentApi, createPrudentClient, type PrudentApi } from '@ark-prudent/api-client';
import type { MonitoringReport } from '@ark-prudent/contracts';
import { SAMPLE_USERS } from '@ark-prudent/database';

/*
 * The sample book's monitoring history, written THROUGH the API as the seeded people would write
 * it. Never SQL: the report sequence, the shortfall rule, the read models and the audit hash chain
 * are the API's to keep, and a row written around them would fail `GET /v1/audit/verify`.
 *
 * Every step first reads what is there and does only what is missing, so the history CONVERGES: a
 * second run writes nothing, and a run that stopped halfway (the API went down, a password was
 * wrong) carries on from where it stopped instead of leaving a chapter half-written for good.
 */

export type SampleUserKey = (typeof SAMPLE_USERS)[number]['key'];

export type HistoryOptions = {
  apiUrl: string;
  /**
   * Every sample account's password: SEED_PASSWORD in development and test, or, on a deployed demo
   * tenant, each account's own password from the `demo:credentials` file.
   */
  password: string | ((person: SampleUserKey) => string);
  /** SEED_EMAIL_DOMAIN: the domain the sample accounts sign in with. */
  emailDomain: string;
  log?: (line: string) => void;
  /** The day the history is written (YYYY-MM-DD). Default: today in Lagos. */
  today?: string;
  /** Tests only: wrap each person's API, to make one call fail and prove the next run recovers. */
  intercept?: (api: PrudentApi, person: SampleUserKey) => PrudentApi;
};

/** Per transaction: how many writes this run made. Zero everywhere means the history was complete. */
export type HistoryResult = { writes: Record<string, number> };

type DraftBody = Parameters<PrudentApi['reports']['draft']>[1];
type UpdateBody = Parameters<PrudentApi['reports']['update']>[1];
type RecommendationBody = Parameters<PrudentApi['recommendations']['record']>[1];
type MilestoneBody = Parameters<PrudentApi['milestones']['set']>[1];

type ReportPlan = {
  content: DraftBody;
  /** The evidence file's name, without extension: a one-page PDF is attached while it is a draft. */
  evidence: string;
  /** The verifier sends it back once with these remarks; the analyst then makes this change. */
  returnedFirst?: { remarks: string; change: UpdateBody };
  /** Left a draft: never submitted. */
  draftOnly?: boolean;
  /** Published by the verifier, with this verdict. Absent: left submitted, waiting for a verifier. */
  publish?: { issuesFound: boolean };
};

/** Today in Lagos, as YYYY-MM-DD: the business's calendar. */
export const lagosToday = (now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const addDays = (isoDate: string, days: number) =>
  new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The milestones still to come are due RELATIVE to the day the history is written, so they stay
 * upcoming whenever it is run: fixed dates would turn them overdue one by one, and each would raise
 * an alert nobody wrote. The permit milestone is overdue on purpose, so its date is fixed.
 */
export function milestoneDueDates(today: string) {
  return { procurement: addDays(today, 35), repayment: addDays(today, 63), permit: '2026-12-20' };
}

/** Whether a report's content differs from a change: what is not yet applied. */
const differs = (r: MonitoringReport, change: UpdateBody) =>
  Object.entries(change).some(
    ([k, v]) => JSON.stringify((r as Record<string, unknown>)[k]) !== JSON.stringify(v),
  );

/** The first line of every sample evidence file: it stands in for evidence and must say so. */
export const ILLUSTRATIVE = 'Illustrative demo evidence - not real-world verification';

/**
 * The evidence a site visit leaves: a real one-page PDF (A4) that says first that it is illustrative,
 * then names the visit, with a correct cross-reference table, so a reviewer who downloads it can open
 * it. ASCII only, so each string's length is its length in bytes.
 */
export function visitNotePdf(title: string): string {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const lines = [
    ILLUSTRATIVE,
    `Site visit note: ${title}`,
    'Sample data for the ARK Prudent assessment demo.',
    'It stands in for the evidence of this visit.',
  ];
  const stream = `BT /F1 14 Tf 56 780 Td 18 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

const visitNote = (title: string) => new Blob([visitNotePdf(title)], { type: 'application/pdf' });

export async function writeSampleHistory(options: HistoryOptions): Promise<HistoryResult> {
  const log = options.log ?? (() => {});
  const sessions = new Map<SampleUserKey, PrudentApi>();
  const client = (token?: string) =>
    createPrudentApi(
      createPrudentClient({ baseUrl: options.apiUrl, timeoutMs: 30_000, getAccessToken: () => token }),
    );

  /** The API as one seeded person, signed in once per run. */
  async function as(key: SampleUserKey): Promise<PrudentApi> {
    const known = sessions.get(key);
    if (known) return known;
    const mailbox = SAMPLE_USERS.find((u) => u.key === key)!.mailbox;
    const session = await client().auth.signIn({
      email: `${mailbox}@${options.emailDomain}`,
      password: typeof options.password === 'string' ? options.password : options.password(key),
    });
    const api = options.intercept ? options.intercept(client(session.token), key) : client(session.token);
    sessions.set(key, api);
    return api;
  }

  const due = milestoneDueDates(options.today ?? lagosToday());
  const analyst = await as('prudent-analyst');
  const verifier = await as('prudent-verifier');
  const admin = await as('prudent-admin');
  const transactions = (await analyst.transactions.list({ perPage: 100 })).items;
  const byReference = (reference: string) => {
    const t = transactions.find((x) => x.reference === reference);
    if (!t) throw new Error(`${reference} is not in this tenant: run \`pnpm db:seed\` first`);
    return t.id;
  };

  const result: HistoryResult = { writes: {} };
  let writes = 0;
  /** Every write goes through here, so the run can say what it changed. */
  const write = async <T>(action: Promise<T>): Promise<T> => {
    const done = await action;
    writes += 1;
    return done;
  };

  const chapters: [string, (transactionId: string) => Promise<void>][] = [
    ['TX-ALPHA-SESAME', alpha],
    ['TX-HORIZON-SOYBEANS', horizon],
    ['TX-MERIDIAN-LITHIUM', meridian],
  ];
  for (const [reference, chapter] of chapters) {
    writes = 0;
    await chapter(byReference(reference));
    result.writes[reference] = writes;
    log(`${reference}: ${writes === 0 ? 'already complete' : `${writes} writes`}`);
  }

  // The scheduled rules, run now so the overdue milestone becomes an alert today rather than at the
  // worker's next run. EVERY run, not only one that wrote: a run that wrote everything and then
  // failed here would otherwise leave every later run with nothing to write and no alert. The API
  // keeps one open alert per rule and transaction, so a repeat changes nothing.
  await admin.alerts.evaluate();
  return result;

  /**
   * One report, taken from wherever it stands to where the plan says it ends. It is found by its
   * period and by what it amends, which the plan never changes.
   */
  async function report(transactionId: string, plan: ReportPlan): Promise<MonitoringReport> {
    const supersedes = plan.content.supersedesReportId ?? null;
    let r =
      (await analyst.reports.forTransaction(transactionId, { perPage: 100 })).items.find(
        (x) =>
          x.periodStart === plan.content.periodStart &&
          x.periodEnd === plan.content.periodEnd &&
          x.supersedesReportId === supersedes,
      ) ?? (await write(analyst.reports.draft(transactionId, plan.content)));

    if (r.status === 'draft' && r.evidence.length === 0)
      r = await write(
        analyst.reports.attachEvidence(r.id, visitNote(plan.evidence), `${plan.evidence}.pdf`, {
          kind: 'inspection_report',
        }),
      );
    if (plan.returnedFirst && r.returns.length === 0 && r.status !== 'published') {
      if (r.status === 'draft') r = await write(analyst.reports.submit(r.id));
      r = await write(verifier.reports.return(r.id, { remarks: plan.returnedFirst.remarks }));
    }
    // Apart from the return, so a run that stopped between the two still makes the change: judged by
    // the content, not by whether a return exists.
    if (plan.returnedFirst && r.status === 'draft' && differs(r, plan.returnedFirst.change))
      r = await write(analyst.reports.update(r.id, plan.returnedFirst.change));
    if (plan.draftOnly) return r;
    if (r.status === 'draft') r = await write(analyst.reports.submit(r.id));
    if (plan.publish && r.status === 'submitted')
      r = await write(verifier.reports.publish(r.id, plan.publish.issuesFound));
    return r;
  }

  /** A recommendation, found by title. */
  async function recommendation(transactionId: string, body: RecommendationBody) {
    const known = (await analyst.recommendations.forTransaction(transactionId, { perPage: 100 })).items.find(
      (x) => x.title === body.title,
    );
    return known ?? (await write(analyst.recommendations.record(transactionId, body)));
  }

  /** A milestone, found by title. */
  async function milestone(transactionId: string, body: MilestoneBody) {
    const known = (await analyst.milestones.forTransaction(transactionId, { perPage: 100 })).items.find(
      (x) => x.title === body.title,
    );
    return known ?? (await write(analyst.milestones.set(transactionId, body)));
  }

  /**
   * Alpha: October verified close to plan; November came in 20 % short, so publishing it raised the
   * shortfall alert. The verifier sent November back once for a missing receipt before publishing.
   */
  async function alpha(transactionId: string) {
    await report(transactionId, {
      content: {
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        visitDates: ['2026-10-28'],
        siteLocation: 'Alpha warehouse, Kano',
        summary: 'Stock counted bag by bag against the warehouse register; 96 tonnes on hand, graded clean.',
        verifiedVolume: '96',
        findings: [
          {
            category: 'procurement',
            severity: 'low',
            note: 'Four tonnes declared but still in transit from Dawanau market on the day of the visit.',
            declaredQuantity: '100',
            verifiedQuantity: '96',
            unit: 'tonne',
          },
        ],
      },
      evidence: 'alpha-october-visit',
      publish: { issuesFound: false },
    });
    await report(transactionId, {
      content: {
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        visitDates: ['2026-11-26', '2026-11-27'],
        siteLocation: 'Alpha warehouse, Kano',
        summary:
          'Eighty tonnes verified against one hundred expected. Alpha says a supplier in Gombe delayed delivery.',
        verifiedVolume: '80',
        findings: [
          {
            category: 'procurement',
            severity: 'high',
            note: 'Twenty tonnes short of the procurement plan; no delivery note for the Gombe consignment.',
            declaredQuantity: '100',
            verifiedQuantity: '80',
            unit: 'tonne',
          },
          {
            category: 'storage',
            severity: 'medium',
            note: 'Two pallets stacked against the north wall, where the roof leaks.',
            condition: 'Bags dry; wall damp.',
          },
        ],
      },
      evidence: 'alpha-november-visit',
      returnedFirst: {
        remarks: 'Attach the warehouse receipt for the Gombe consignment, or say plainly that there is none.',
        change: {
          summary:
            'Eighty tonnes verified against one hundred expected. Alpha says a supplier in Gombe delayed delivery; no warehouse receipt exists for that consignment.',
        },
      },
      publish: { issuesFound: true },
    });

    const shortfall = (await analyst.alerts.forTransaction(transactionId)).items.find(
      (a) => a.rule === 'procurement_shortfall',
    );
    if (shortfall?.status === 'open')
      await write(
        verifier.alerts.acknowledge(
          shortfall.id,
          'Called Alpha on 2 December; reconciling with the supplier.',
        ),
      );
    const gombe = await recommendation(transactionId, {
      title: 'Reconcile the Gombe consignment',
      action:
        'Produce the supplier contract and delivery schedule for the twenty tonnes, or a revised procurement plan.',
      priority: 'high',
      responsibleParty: 'investee',
      dueDate: '2027-01-15',
      ...(shortfall ? { alertId: shortfall.id } : {}),
    });
    if (gombe.status === 'open' && !gombe.investeeResponse)
      await write(
        (await as('alpha-user')).recommendations.respond(
          gombe.id,
          'Agreed. The supplier has confirmed delivery for the second week of January; contract sent by email.',
        ),
      );
    await recommendation(transactionId, {
      title: 'Move stock off the north wall',
      action: 'Restack the two pallets on the north wall onto raised pallets until the roof is repaired.',
      priority: 'medium',
      responsibleParty: 'investee',
      dueDate: '2026-12-20',
    });
    await milestone(transactionId, {
      kind: 'procurement',
      title: 'Full procurement verified',
      description: 'One hundred tonnes of sesame verified in the Kano warehouse.',
      dueDate: due.procurement,
      targetVolume: '100',
    });
    await milestone(transactionId, {
      kind: 'repayment',
      title: 'Half the principal repaid',
      dueDate: due.repayment,
      targetAmount: '5000000000',
    });
  }

  /**
   * Horizon: the first report was published, then amended when the weighbridge tickets were
   * recounted; December's report is submitted and waiting for a verifier.
   */
  async function horizon(transactionId: string) {
    const first = await report(transactionId, {
      content: {
        periodStart: '2026-10-15',
        periodEnd: '2026-11-30',
        visitDates: ['2026-11-20'],
        siteLocation: 'Horizon silo, Makurdi',
        summary: 'Ninety-five tonnes of soybeans verified by weighbridge ticket; moisture within contract.',
        verifiedVolume: '95',
        findings: [],
      },
      evidence: 'horizon-november-visit',
      publish: { issuesFound: false },
    });
    const amended = await report(transactionId, {
      content: {
        periodStart: '2026-10-15',
        periodEnd: '2026-11-30',
        visitDates: ['2026-11-20'],
        siteLocation: 'Horizon silo, Makurdi',
        summary:
          'Ninety-seven tonnes verified: two weighbridge tickets were missed in the first count and have been checked against the silo log.',
        verifiedVolume: '97',
        findings: [],
        supersedesReportId: first.id,
        amendmentReason: 'Two weighbridge tickets were left out of the first count.',
      },
      evidence: 'horizon-weighbridge-recount',
      publish: { issuesFound: false },
    });
    await report(transactionId, {
      content: {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        visitDates: ['2026-12-18'],
        siteLocation: 'Horizon silo, Makurdi',
        summary: 'Ninety-nine tonnes on hand; the offtaker collected its first lot on 15 December.',
        verifiedVolume: '99',
        findings: [],
      },
      evidence: 'horizon-december-visit',
    });

    const offtake = await milestone(transactionId, {
      kind: 'activity',
      title: 'Offtake contract signed',
      description: 'A signed offtake contract with a processor for at least half the volume.',
      dueDate: '2026-12-15',
    });
    if (offtake.status !== 'achieved' && offtake.status !== 'cancelled')
      await write(
        analyst.milestones.achieve(offtake.id, {
          reportId: amended.id,
          note: 'Contract with a Lagos processor seen on the November visit.',
        }),
      );
  }

  /**
   * Meridian: September verified in full; a manual alert on the export permit; one recommendation
   * done and one withdrawn; the permit milestone is overdue; the next report is still a draft.
   */
  async function meridian(transactionId: string) {
    await report(transactionId, {
      content: {
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        visitDates: ['2026-09-24'],
        siteLocation: 'Meridian yard, Nasarawa',
        summary: 'Twenty tonnes of lithium ore verified in sealed bags; assay certificates on file.',
        verifiedVolume: '20',
        findings: [],
      },
      evidence: 'meridian-september-visit',
      publish: { issuesFound: false },
    });

    const permitAlert = 'Export permit renewal pending';
    if (!(await analyst.alerts.forTransaction(transactionId)).items.some((a) => a.title === permitAlert))
      await write(
        analyst.alerts.raise(transactionId, {
          title: permitAlert,
          detail:
            'The Ministry of Solid Minerals has not yet renewed the export permit, which lapsed on 30 November. Shipment cannot leave until it does.',
          severity: 'medium',
        }),
      );
    const assay = await recommendation(transactionId, {
      title: 'Confirm the assay with a second laboratory',
      action: 'Send a sealed sample to a second accredited laboratory and file the certificate.',
      priority: 'medium',
      responsibleParty: 'prudent',
    });
    if (assay.status === 'open')
      await write(
        admin.recommendations.complete(assay.id, 'Second certificate received on 14 October; grades agree.'),
      );
    const insurance = await recommendation(transactionId, {
      title: 'Insure the yard stock',
      action: 'Ask the investor whether the yard stock should carry separate insurance.',
      priority: 'low',
      responsibleParty: 'investor',
    });
    if (insurance.status === 'open')
      await write(
        admin.recommendations.withdraw(
          insurance.id,
          'The investment agreement already requires the investee to insure the stock.',
        ),
      );
    await milestone(transactionId, {
      kind: 'activity',
      title: 'Export permit renewed',
      dueDate: due.permit,
    });
    await report(transactionId, {
      content: {
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        visitDates: ['2026-12-17'],
        siteLocation: 'Meridian yard, Nasarawa',
        summary:
          'Yard visited; bags intact; counting waits on the permit before the stock is moved for shipment.',
        verifiedVolume: '20',
        findings: [],
      },
      evidence: 'meridian-december-visit',
      draftOnly: true,
    });
  }
}
