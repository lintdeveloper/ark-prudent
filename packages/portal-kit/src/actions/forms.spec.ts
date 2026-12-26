import { describe, expect, it } from 'vitest';
import {
  isIsoDate,
  parseNaira,
  readContact,
  readNewReport,
  readRecommendation,
  readRepayment,
  readRequiredText,
} from './forms.js';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('parseNaira: exact kobo, never a float', () => {
  it.each([
    ['5,000,000', '500000000'],
    ['₦1,250.50', '125050'],
    ['0.1', '10'],
    ['0.07', '7'],
    [' 12 ', '1200'],
    // A float would give 900719925474099100; BigInt keeps every digit.
    ['9007199254740993', '900719925474099300'],
  ])('%s → %s kobo', (input, kobo) => expect(parseNaira(input)).toBe(kobo));

  it.each(['', 'abc', '1.234', '-5', '1e6', '5.', '.5', '1,000.0.0'])('refuses %j', (input) =>
    expect(parseNaira(input)).toBeUndefined(),
  );
});

describe('isIsoDate', () => {
  it('accepts a real date', () => expect(isIsoDate('2026-12-26')).toBe(true));
  it.each(['2026-02-30', '2026-13-01', '26-12-2026', '2026-12-26T00:00:00Z', ''])('refuses %j', (d) =>
    expect(isIsoDate(d)).toBe(false),
  );
});

describe('readRepayment', () => {
  const ok = { transactionId: 'tx-1', reference: ' RCPT-1 ', amount: '5,000,000', receivedOn: '2026-12-20' };
  it('reads a good form, trimmed and in kobo', () =>
    expect(readRepayment(form(ok))).toEqual({
      ok: true,
      value: { transactionId: 'tx-1', reference: 'RCPT-1', amount: '500000000', receivedOn: '2026-12-20' },
    }));
  it('refuses a zero amount', () =>
    expect(readRepayment(form({ ...ok, amount: '0' }))).toEqual({ ok: false, error: 'invalid_amount' }));
  it('refuses a malformed amount', () =>
    expect(readRepayment(form({ ...ok, amount: '5m' }))).toEqual({ ok: false, error: 'invalid_amount' }));
  it('refuses a blank reference', () =>
    expect(readRepayment(form({ ...ok, reference: '  ' }))).toEqual({ ok: false, error: 'missing_fields' }));
  it('refuses an impossible date', () =>
    expect(readRepayment(form({ ...ok, receivedOn: '2026-02-30' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    }));
});

describe('readNewReport', () => {
  const ok = {
    transactionId: 'tx-1',
    visitDate: '2026-12-20',
    siteLocation: 'Kano warehouse',
    verifiedVolume: '92',
    summary: 'Visited.',
  };
  it('reads a good form', () => expect(readNewReport(form(ok)).ok).toBe(true));
  it.each([['-1'], [''], ['abc'], ['Infinity']])('refuses a volume of %j', (v) =>
    expect(readNewReport(form({ ...ok, verifiedVolume: v }))).toEqual({ ok: false, error: 'invalid_volume' }),
  );
  it('accepts a verified volume of zero', () =>
    expect(readNewReport(form({ ...ok, verifiedVolume: '0' })).ok).toBe(true));
  it('needs the site, as the API does', () =>
    expect(readNewReport(form({ ...ok, siteLocation: ' ' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    }));
  it('refuses a blank summary', () =>
    expect(readNewReport(form({ ...ok, summary: ' ' }))).toEqual({ ok: false, error: 'missing_fields' }));
});

describe('readRecommendation', () => {
  const ok = {
    transactionId: 'tx-1',
    title: 'Insure the stock',
    detail: 'Name the investor as loss payee',
    priority: 'high',
    responsible: 'investee',
    dueDate: '2027-01-15',
  };
  it('reads a good form', () => expect(readRecommendation(form(ok)).ok).toBe(true));
  it('refuses a crafted priority instead of quietly defaulting it', () =>
    expect(readRecommendation(form({ ...ok, priority: 'urgent' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    }));
  it('refuses an investee action with no due date, as the API does', () =>
    expect(readRecommendation(form({ ...ok, dueDate: '' }))).toEqual({
      ok: false,
      error: 'due_date_required',
    }));
  it('lets a Prudent action go without a due date', () =>
    expect(readRecommendation(form({ ...ok, responsible: 'prudent', dueDate: '' })).ok).toBe(true));
  it('refuses an empty action, which the API would refuse', () =>
    expect(readRecommendation(form({ ...ok, detail: ' ' }))).toEqual({ ok: false, error: 'missing_fields' }));
  it('refuses a crafted party', () =>
    expect(readRecommendation(form({ ...ok, responsible: 'everyone' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    }));
});

describe('readRequiredText and readContact', () => {
  it('refuses blank remarks with their own code', () =>
    expect(readRequiredText(form({ remarks: '  ' }), 'remarks', 'remarks_required')).toEqual({
      ok: false,
      error: 'remarks_required',
    }));
  it('trims a note', () =>
    expect(readRequiredText(form({ note: ' seen ' }), 'note', 'note_required')).toEqual({
      ok: true,
      value: 'seen',
    }));
  it('refuses a bad email', () =>
    expect(readContact(form({ email: 'nope', phone: '1' }))).toEqual({
      ok: false,
      error: 'invalid_email',
    }));
  it('refuses a missing phone', () =>
    expect(readContact(form({ email: 'a@b.co', phone: ' ' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    }));
});
