import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RecommendationView, TransactionSummary } from '../data/types.js';
import { RecommendationList, TransactionList } from './lists.js';

const rec = (status: RecommendationView['status']): RecommendationView => ({
  id: `rec-${status}`,
  transaction: { id: 'tx-1', reference: 'TX-1' },
  title: `A ${status} recommendation`,
  detail: 'Do the thing.',
  priority: 'high',
  responsible: 'investee',
  dueDate: '2027-01-15',
  status,
  recordedBy: 'Ada',
  recordedOn: '2026-11-28',
  overdue: false,
  alertId: null,
  response: null,
  closed: null,
});

const render = (r: RecommendationView) =>
  renderToStaticMarkup(
    createElement(RecommendationList, {
      items: [r],
      action: (x: RecommendationView) => createElement('button', null, `Mark done ${x.id}`),
    }),
  );

describe('RecommendationList', () => {
  it('offers the action on an open recommendation, with its priority', () => {
    const html = render(rec('open'));
    expect(html).toContain('Mark done rec-open');
    expect(html).toContain('High');
  });
  it('shows a withdrawn one as withdrawn, with no action the API would refuse', () => {
    const html = render(rec('withdrawn'));
    expect(html).toContain('Withdrawn');
    expect(html).not.toContain('Mark done');
    expect(html).not.toContain('High');
  });
  it('shows a done one as done, with no action', () => {
    const html = render(rec('done'));
    expect(html).toContain('Done');
    expect(html).not.toContain('Mark done');
  });
});

describe('RecommendationList: what was said and how it closed', () => {
  it('shows the investee response, with who gave it', () => {
    const html = render({
      ...rec('open'),
      response: { by: 'Alpha User', on: '2026-12-01', text: 'Agreed; contracted.' },
    });
    expect(html).toContain('Agreed; contracted.');
    expect(html).toContain('Alpha User responded');
  });
  it('says how it closed: confirmed with a note, or withdrawn with a reason', () => {
    expect(
      render({ ...rec('done'), closed: { by: 'Ada', on: '2026-12-02', note: 'Receipts seen.' } }),
    ).toContain('Confirmed by Ada');
    expect(
      render({ ...rec('withdrawn'), closed: { by: 'Ada', on: '2026-12-02', note: 'Plan changed.' } }),
    ).toContain('Withdrawn by Ada');
  });
  it('marks an open one past its due date as overdue, in place of its priority', () => {
    const html = render({ ...rec('open'), overdue: true });
    expect(html).toContain('Overdue');
    expect(html).not.toContain('>High<');
  });
});

describe('the transaction list counts unresolved alerts, not only open ones', () => {
  const tx = (unresolvedAlerts: number): TransactionSummary => ({
    id: 'tx-1',
    reference: 'TX-1',
    commodity: 'Sesame',
    investee: { id: 'o-1', name: 'Alpha' },
    investor: { id: 'o-2', name: 'Investor A' },
    currency: 'NGN',
    capitalDeployed: '10000000000',
    principalRepaid: '0',
    outstandingPrincipal: '10000000000',
    startDate: '2026-10-01',
    maturityDate: '2027-03-31',
    status: 'active',
    unresolvedAlerts,
  });
  const text = (n: number) =>
    renderToStaticMarkup(createElement(TransactionList, { items: [tx(n)], show: 'investor' })).replace(
      /<[^>]+>/g,
      ' ',
    );

  // The count includes acknowledged alerts, which the alerts page files under "Acknowledged", not "Open".
  it('says "unresolved", so one acknowledged alert does not read as one open alert', () => {
    expect(text(1)).toContain('1 unresolved alert');
    expect(text(1)).not.toContain('open alert');
    expect(text(2)).toContain('2 unresolved alerts');
  });
});
