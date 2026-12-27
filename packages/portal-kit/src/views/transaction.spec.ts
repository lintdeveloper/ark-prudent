import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MarketView } from '../data/types.js';
import { MarketCard } from './transaction.js';

const market = (freshness: MarketView['freshness']): MarketView => ({
  commodity: 'Sesame',
  origin: 'market',
  basisNote: 'Quoted per tonne.',
  unit: 'tonne',
  pricePerTonne: '120000000',
  currency: 'NGN',
  sourcePrice: '1,200,000 NGN/tonne',
  source: 'Example source',
  sourceUrl: 'https://example.org/series',
  period: '2026-10',
  fetchedAt: '2026-10-31T08:30:00.000Z',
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

/** Assessment §4 and A9: a simulated price says so on the transaction page; a missing one says why. */
describe('MarketCard origin and availability', () => {
  it('labels a simulated price simulated, with its basis and when it was retrieved', () => {
    const html = render({ ...market('current'), origin: 'simulated', basisNote: 'SIMULATED. No free feed.' });
    expect(html).toContain('Simulated');
    expect(html).toContain('SIMULATED. No free feed.');
    expect(html).toContain('Retrieved 31 Oct 2026, 09:30:00 WAT.');
  });

  it('labels a benchmark-derived price derived', () => {
    expect(render({ ...market('current'), origin: 'derived' })).toContain('Derived from a benchmark');
  });

  it('gives a market price no origin label, and prices it in the transaction unit', () => {
    const html = render(market('current'));
    expect(html).not.toContain('Simulated');
    expect(html).not.toContain('Derived');
    expect(html).toContain('tonne');
  });

  it("gives the API's reason when there is no price, never a zero", () => {
    const html = renderToStaticMarkup(
      createElement(MarketCard, { market: { unavailable: 'No naira rate yet.' } }),
    );
    expect(html).toContain('No naira rate yet.');
    expect(html).not.toContain('₦0');
  });
});
