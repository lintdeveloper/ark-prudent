import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MarketView } from '../data/types.js';
import { MarketCard } from './transaction.js';

const market = (freshness: MarketView['freshness']): MarketView => ({
  commodity: 'Sesame',
  pricePerTonne: '120000000',
  currency: 'NGN',
  sourcePrice: '1,200,000 NGN/tonne',
  source: 'Example source',
  sourceUrl: 'https://example.org/series',
  period: '2026-10',
  fetchedOn: '2026-10-31',
  freshness,
  verifiedValue: '240000000',
  coverPct: 120,
});

const render = (m: MarketView) => renderToStaticMarkup(createElement(MarketCard, { market: m }));

/** ARK-28: a stale price is labelled stale, next to its period; a current one is not. */
describe('MarketCard freshness', () => {
  it('labels a stale price stale, with its period', () => {
    expect(render(market('stale'))).toContain('Stale · 2026-10');
  });

  it('shows a current price with its period and no stale label', () => {
    const html = render(market('current'));
    expect(html).toContain('2026-10');
    expect(html).not.toMatch(/stale/i);
  });
});
