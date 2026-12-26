import { describe, expect, it } from 'vitest';
import { pageHref, paginate, PER_PAGE } from './paging.js';

const list = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('paginate', () => {
  it('shows 25 a page, and the last page holds what is left', () => {
    expect(PER_PAGE).toBe(25);
    const first = paginate(list(73), undefined);
    expect(first).toMatchObject({ page: 1, pages: 3, from: 1, to: 25, total: 73 });
    expect(first.items[0]).toBe(1);
    const last = paginate(list(73), '3');
    expect(last).toMatchObject({ page: 3, from: 51, to: 73 });
    expect(last.items).toHaveLength(23);
  });

  it('pages a list that ends exactly on a page boundary without an empty last page', () => {
    expect(paginate(list(50), undefined).pages).toBe(2);
    expect(paginate(list(26), '2').items).toEqual([26]);
  });

  it('clamps a page past the end, below 1, or not a number to one that has items', () => {
    expect(paginate(list(30), '9').page).toBe(2);
    expect(paginate(list(30), '0').page).toBe(1);
    for (const bad of ['-1', 'abc', '1.5', '', '9999999']) expect(paginate(list(30), bad).page).toBe(1);
  });

  it('an empty list is one empty page', () => {
    expect(paginate([], '4')).toEqual({ items: [], page: 1, pages: 1, from: 0, to: 0, total: 0 });
  });
});

describe('pageHref', () => {
  it('keeps the other query values, drops undefined ones, and leaves page 1 bare', () => {
    expect(pageHref('/alerts', { status: 'open' }, 2)).toBe('/alerts?status=open&page=2');
    expect(pageHref('/alerts', { status: 'open' }, 1)).toBe('/alerts?status=open');
    expect(pageHref('/alerts', { status: undefined }, 1)).toBe('/alerts');
    expect(pageHref('/alerts', { page: '7' }, 3)).toBe('/alerts?page=3');
  });
});
