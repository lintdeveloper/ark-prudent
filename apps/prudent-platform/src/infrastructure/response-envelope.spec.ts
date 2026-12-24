import { describe, expect, it } from 'vitest';
import { ApiException } from './api-exception';
import { paginate } from './response-envelope';

const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));

describe('paginate', () => {
  it('pages by cursor with no gaps and no repeats', () => {
    const p1 = paginate(items, (i) => i.id, { perPage: 2 });
    expect(p1.data.map((i) => i.id)).toEqual(['a', 'b']);
    expect(p1.meta).toEqual({ perPage: 2, nextCursor: 'b' });
    const p2 = paginate(items, (i) => i.id, { perPage: 2, cursor: 'b' });
    expect(p2.data.map((i) => i.id)).toEqual(['c', 'd']);
    const p3 = paginate(items, (i) => i.id, { perPage: 2, cursor: 'd' });
    expect(p3.data.map((i) => i.id)).toEqual(['e']);
    expect(p3.meta.nextCursor).toBeNull();
  });

  it('refuses a cursor that names nothing in the list, instead of restarting at page 1', () => {
    const error = (() => {
      try {
        paginate(items, (i) => i.id, { perPage: 2, cursor: 'gone' });
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(ApiException);
    expect((error as ApiException).code).toBe('validation_failed');
  });

  it('has no next cursor when the page holds the rest exactly', () => {
    expect(paginate(items, (i) => i.id, { perPage: 5 }).meta.nextCursor).toBeNull();
  });
});
