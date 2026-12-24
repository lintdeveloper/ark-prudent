import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { MonitoringReport } from './monitoring-report.aggregate';
import type { ReportContent } from './types';

const T0 = new Date('2026-12-27T09:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const ANALYST = 'user-analyst';
const ADMIN = 'user-admin';
const VERIFIER = 'user-verifier';

const content = (over: Partial<ReportContent> = {}): ReportContent => ({
  periodStart: '2026-12-01',
  periodEnd: '2026-12-20',
  visitDates: ['2026-12-18', '2026-12-10', '2026-12-18'],
  siteLocation: '  Dawanau warehouse, Kano ',
  summary: 'Procurement behind plan.',
  verifiedVolume: '80.000',
  findings: [
    {
      category: 'procurement',
      severity: 'high',
      note: '80 t in store against 100 t expected.',
      declaredQuantity: '100.000',
      verifiedQuantity: '80.000',
      unit: 'tonne',
    },
  ],
  ...over,
});
const draft = (by = ANALYST) =>
  MonitoringReport.draft({
    tenantId: 'tenant-1',
    transactionId: 'tx-alpha',
    reference: 'PMR-2026-0001',
    content: content(),
    byUserId: by,
    now: T0,
  });
const submitted = () => {
  const r = draft();
  r.submit(ANALYST, at(5));
  return r;
};
const published = () => {
  const r = submitted();
  r.publish(true, VERIFIER, at(10));
  return r;
};
const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, fields: e.details.fields };
    throw e;
  }
  throw new Error('expected a refusal');
};
const photo = {
  kind: 'photo' as const,
  fileName: 'bay-3.jpg',
  contentType: 'image/jpeg' as const,
  size: 10,
  sha256: 'a'.repeat(64),
  capturedAt: null,
  capturedAtSource: null,
  latitude: null,
  longitude: null,
  locationSource: null,
};

describe('MonitoringReport: drafting', () => {
  it('starts as a draft by its author, with tidy content and one drafted event', () => {
    const r = draft();
    const s = r.toSnapshot();
    expect(s).toMatchObject({
      status: 'draft',
      revision: 1,
      supersedesReportId: null,
      siteLocation: 'Dawanau warehouse, Kano',
      visitDates: ['2026-12-10', '2026-12-18'],
      contributorUserIds: [ANALYST],
      createdByUserId: ANALYST,
    });
    expect(r.pullDomainEvents().map((e) => e.getEventName())).toEqual(['monitoring_report.drafted']);
  });

  it('refuses a period that ends before it starts, on drafting and on editing', () => {
    const bad = content({ periodStart: '2026-12-20', periodEnd: '2026-12-01' });
    expect(
      failure(() =>
        MonitoringReport.draft({
          tenantId: 't',
          transactionId: 'x',
          reference: 'PMR-2026-0001',
          content: bad,
          byUserId: ANALYST,
          now: T0,
        }),
      ).fields,
    ).toEqual([{ field: 'periodEnd', code: 'invalid_value', message: 'The period ends before it starts.' }]);
    expect(failure(() => draft().edit({ periodEnd: '2026-11-30' }, ANALYST, T0)).code).toBe(
      'validation_failed',
    );
  });

  it('records everyone who edits it or adds evidence as a contributor', () => {
    const r = draft();
    r.edit({ summary: 'Revised.' }, ADMIN, at(1));
    r.attachEvidence(photo, 'user-field', at(2));
    expect(r.toSnapshot().contributorUserIds).toEqual([ANALYST, ADMIN, 'user-field']);
    expect(r.toSnapshot().summary).toBe('Revised.');
    expect(r.newEvidence()).toHaveLength(1);
    expect(r.toSnapshot().updatedAt).toEqual(at(2));
  });
});

describe('MonitoringReport: review and publication', () => {
  it('cannot be edited, given evidence or submitted again once submitted', () => {
    const r = submitted();
    expect(failure(() => r.edit({ summary: 'x' }, ANALYST, at(6))).code).toBe('report_not_editable');
    expect(failure(() => r.attachEvidence(photo, ANALYST, at(6))).code).toBe('report_not_editable');
    expect(failure(() => r.submit(ANALYST, at(6))).code).toBe('report_not_editable');
  });

  it("goes back to draft with the reviewer's remarks, and those remarks are required", () => {
    const r = submitted();
    expect(failure(() => r.returnToDraft('   ', VERIFIER, at(6))).fields).toEqual([
      { field: 'remarks', code: 'invalid_value', message: 'Say what needs changing.' },
    ]);
    r.returnToDraft(' Add the warehouse receipt. ', VERIFIER, at(7));
    expect(r.toSnapshot()).toMatchObject({ status: 'draft', submittedAt: null, submittedByUserId: null });
    expect(r.newReturns().map((x) => [x.remarks, x.byUserId])).toEqual([
      ['Add the warehouse receipt.', VERIFIER],
    ]);
    expect(r.toSnapshot().contributorUserIds).not.toContain(VERIFIER); // reviewing is not contributing
  });

  it('is published by someone who did not contribute, with their attestation', () => {
    const r = published();
    expect(r.toSnapshot()).toMatchObject({
      status: 'published',
      publishedByUserId: VERIFIER,
      publishedAt: at(10),
      issuesFound: true,
      submittedByUserId: ANALYST,
    });
  });

  it('refuses publication by anyone who contributed: the author, an editor, an uploader, the submitter', () => {
    for (const contributor of [ANALYST, ADMIN, 'user-field', 'user-submitter']) {
      const r = draft();
      r.edit({ summary: 'x' }, ADMIN, at(1));
      r.attachEvidence(photo, 'user-field', at(2));
      r.submit('user-submitter', at(3));
      expect(failure(() => r.publish(false, contributor, at(4))).code).toBe('maker_checker_required');
      expect(r.status).toBe('submitted');
    }
  });

  it('can only be published or returned once submitted', () => {
    expect(failure(() => draft().publish(true, VERIFIER, T0)).code).toBe('report_not_submitted');
    expect(failure(() => draft().returnToDraft('x', VERIFIER, T0)).code).toBe('report_not_submitted');
    expect(failure(() => published().publish(true, ADMIN, T0)).code).toBe('report_not_submitted');
  });

  it('raises one named event per step, in order, and none for a refused step', () => {
    const r = draft();
    r.attachEvidence(photo, ANALYST, at(1));
    r.submit(ANALYST, at(2));
    r.returnToDraft('Missing receipt.', VERIFIER, at(3));
    r.submit(ANALYST, at(4));
    expect(() => r.publish(true, ANALYST, at(5))).toThrow();
    r.publish(false, VERIFIER, at(6));
    expect(r.pullDomainEvents().map((e) => e.getEventName())).toEqual([
      'monitoring_report.drafted',
      'monitoring_report.evidence_added',
      'monitoring_report.submitted',
      'monitoring_report.returned',
      'monitoring_report.submitted',
      'monitoring_report.published',
    ]);
  });
});

describe('MonitoringReport: amendment', () => {
  it('starts the next revision of the same reference, naming what it replaces and why', () => {
    const original = published();
    const amendment = MonitoringReport.amend(original, {
      content: content({ verifiedVolume: '85.000' }),
      reason: 'Recount after rain damage was cleared.',
      byUserId: ADMIN,
      now: at(20),
    });
    expect(amendment.toSnapshot()).toMatchObject({
      reference: 'PMR-2026-0001',
      revision: 2,
      supersedesReportId: original.id.value,
      amendmentReason: 'Recount after rain damage was cleared.',
      status: 'draft',
      transactionId: 'tx-alpha',
    });
  });

  it('can only amend a published report', () => {
    const args = { content: content(), reason: 'r', byUserId: ADMIN, now: T0 };
    expect(failure(() => MonitoringReport.amend(draft(), args)).code).toBe('report_not_amendable');
    expect(failure(() => MonitoringReport.amend(submitted(), args)).code).toBe('report_not_amendable');
  });

  it('supersedes the original when published, and the original then never changes', () => {
    const original = published();
    const amendment = MonitoringReport.amend(original, {
      content: content(),
      reason: 'r',
      byUserId: ADMIN,
      now: at(20),
    });
    amendment.submit(ADMIN, at(21));
    amendment.publish(false, VERIFIER, at(22));
    original.supersede(amendment, VERIFIER, at(22));
    expect(original.toSnapshot()).toMatchObject({
      status: 'superseded',
      supersededAt: at(22),
      publishedAt: at(10),
    });
    expect(failure(() => original.edit({ summary: 'x' }, ADMIN, at(23))).code).toBe('report_not_editable');
    expect(() => original.supersede(amendment, VERIFIER, at(24))).toThrow();
    expect(() => draft().supersede(amendment, VERIFIER, at(24))).toThrow();
  });

  it('round-trips through its snapshot with no pending events, evidence or returns', () => {
    const r = draft();
    r.attachEvidence(photo, ANALYST, at(1));
    const back = MonitoringReport.fromPersistence(
      r.toSnapshot(),
      r.newEvidence().map((e) => e.toSnapshot()),
    );
    expect(back.toSnapshot()).toEqual(r.toSnapshot());
    expect(back.allEvidence()).toHaveLength(1);
    expect(back.newEvidence()).toEqual([]);
    expect(back.pullDomainEvents()).toEqual([]);
  });
});
