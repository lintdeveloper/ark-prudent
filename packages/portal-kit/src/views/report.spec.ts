import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReportView } from '../data/types.js';
import { ReviewTrail } from './report.js';

const report = (over: Partial<ReportView> = {}): ReportView => ({
  id: 'r2',
  reference: 'PMR-2026-0003',
  revision: 2,
  version: '2026-12-26T10:00:00.000Z',
  transaction: { id: 't1', reference: 'TX-HORIZON-SOYBEANS' } as ReportView['transaction'],
  status: 'published',
  period: { from: '2026-11-01', to: '2026-11-30' },
  visitDates: ['2026-11-20'],
  siteLocation: 'Horizon depot',
  verifiedVolume: 97,
  unit: 't',
  summary: 'Recounted.',
  findings: [],
  issuesFound: false,
  author: 'Prudent Analyst',
  draftedOn: '2026-12-20',
  contributors: [],
  submittedOn: '2026-12-21',
  publishedOn: '2026-12-22',
  publishedBy: 'Prudent Verifier',
  supersededOn: null,
  returnRemarks: null,
  supersedes: null,
  supersededBy: null,
  amendmentReason: null,
  evidence: [],
  ...over,
});

const render = (r: ReportView, full: boolean) =>
  renderToStaticMarkup(createElement(ReviewTrail, { report: r, full }));

/** Assessment A8: a published report shows who created, verified and amended it, and when. */
describe('ReviewTrail as an investor or investee sees it', () => {
  it('names who drafted it and who verified and published it, each with a date', () => {
    const html = render(report(), false);
    expect(html).toContain('Drafted');
    expect(html).toContain('Prudent Analyst');
    expect(html).toContain('20 Dec 2026');
    expect(html).toContain('Verified and published');
    expect(html).toContain('Prudent Verifier');
    expect(html).toContain('22 Dec 2026');
    expect(html).not.toContain('Submitted for verification');
  });

  it('says a correction corrects its revision, and when a later one replaced it', () => {
    const corrected = report({ supersedes: { id: 'r1', reference: 'PMR-2026-0003', revision: 1 } });
    expect(render(corrected, false)).toContain('Correction of revision 1 drafted');
    const replaced = report({
      revision: 1,
      supersededBy: { id: 'r2', reference: 'PMR-2026-0003', revision: 2 },
      supersededOn: '2026-12-24',
    });
    const html = render(replaced, false);
    expect(html).toContain('Replaced by revision 2');
    expect(html).toContain('24 Dec 2026');
  });
});

describe('ReviewTrail as Prudent sees it', () => {
  it('adds when it was submitted for verification', () => {
    expect(render(report(), true)).toContain('Submitted for verification');
  });
});
