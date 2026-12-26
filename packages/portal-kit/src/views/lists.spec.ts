import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RecommendationView } from '../data/types.js';
import { RecommendationList } from './lists.js';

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
  closureNote: null,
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
