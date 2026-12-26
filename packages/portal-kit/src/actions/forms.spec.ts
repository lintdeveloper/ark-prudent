import { describe, expect, it } from 'vitest';
import {
  isIsoDate,
  parseNaira,
  readAlert,
  readConfirmation,
  readMilestone,
  readMilestoneRevision,
  readAmendment,
  readDecimal,
  readEvidence,
  readFinding,
  readReportContent,
  readShownFinding,
  readContact,
  readNewReport,
  readRecommendation,
  readRepayment,
  readRequiredText,
  readCommodities,
  readInvitation,
  readNewOrganization,
  readNewTransaction,
  readOrganizationChange,
  readRoleChange,
  readReversal,
  readTermChange,
  thresholdBps,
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

const content = (over: Record<string, string> = {}, visits: string[] = ['2026-11-20']) => {
  const f = form({
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    siteLocation: 'Gombe warehouse',
    summary: 'Counted 82 t.',
    verifiedVolume: '82.5',
    ...over,
  });
  for (const v of visits) f.append('visitDate', v);
  return f;
};

describe("readDecimal: the API's decimal, up to 3 places", () => {
  it.each([
    ['82', '82'],
    ['1,250.125', '1250.125'],
    [' 0.5 ', '0.5'],
  ])('reads %j as %j', (input, out) => expect(readDecimal(input)).toBe(out));
  it.each(['-1', '1.2345', '1e3', 'abc', '.5'])('refuses %j', (input) =>
    expect(readDecimal(input)).toBeUndefined(),
  );
});

describe('readReportContent', () => {
  it('reads the content, merging and ordering the visit dates and skipping blanks', () => {
    expect(readReportContent(content({}, ['2026-11-20', '', '2026-11-05', '2026-11-20']))).toEqual({
      ok: true,
      value: {
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        visitDates: ['2026-11-05', '2026-11-20'],
        siteLocation: 'Gombe warehouse',
        summary: 'Counted 82 t.',
        verifiedVolume: '82.5',
      },
    });
  });
  it('reads a blank volume as not measured, never as zero', () => {
    const parsed = readReportContent(content({ verifiedVolume: '' }));
    expect(parsed.ok && parsed.value.verifiedVolume).toBeNull();
  });
  it.each([
    ['no visit', content({}, ['']), 'missing_fields'],
    ['no summary', content({ summary: '  ' }), 'missing_fields'],
    ['a date that is not one', content({ periodEnd: '2026-11-31' }), 'invalid_date'],
    [
      'a period that ends before it starts',
      content({ periodStart: '2026-12-01' }, ['2026-12-01']),
      'invalid_period',
    ],
    ['a visit outside the period', content({}, ['2026-12-02']), 'invalid_period'],
    ['a negative volume', content({ verifiedVolume: '-3' }), 'invalid_volume'],
    ['a volume with 4 decimals', content({ verifiedVolume: '1.2345' }), 'invalid_volume'],
  ])('refuses %s', (_, f, error) => expect(readReportContent(f)).toEqual({ ok: false, error }));
});

describe('readAmendment', () => {
  it('needs a reason, on top of valid content', () => {
    expect(readAmendment(content({ supersedesReportId: 'r1', amendmentReason: ' ' }))).toEqual({
      ok: false,
      error: 'reason_required',
    });
    const parsed = readAmendment(
      content({ supersedesReportId: 'r1', amendmentReason: 'Weighbridge tickets.' }),
    );
    expect(parsed.ok && [parsed.value.previousId, parsed.value.amendmentReason]).toEqual([
      'r1',
      'Weighbridge tickets.',
    ]);
  });
});

describe('readFinding', () => {
  const finding = (over: Record<string, string> = {}) =>
    form({ 'f.category': 'storage', 'f.severity': 'high', 'f.note': 'Damp north wall.', ...over });
  it('reads a finding with only its required fields, the rest null', () => {
    expect(readFinding(finding(), 'f.')).toEqual({
      ok: true,
      value: {
        category: 'storage',
        severity: 'high',
        note: 'Damp north wall.',
        declaredQuantity: null,
        verifiedQuantity: null,
        unit: null,
        condition: null,
      },
    });
  });
  it('records no unit when there is no quantity: the form pre-fills one, and it would measure nothing', () => {
    const parsed = readFinding(finding({ 'f.unit': 'tonne' }), 'f.');
    expect(parsed.ok && parsed.value.unit).toBeNull();
  });
  it('reads quantities with their unit', () => {
    const parsed = readFinding(
      finding({ 'f.declaredQuantity': '100', 'f.verifiedQuantity': '82', 'f.unit': 't' }),
      'f.',
    );
    expect(
      parsed.ok && [parsed.value.declaredQuantity, parsed.value.verifiedQuantity, parsed.value.unit],
    ).toEqual(['100', '82', 't']);
  });
  it.each([
    ['a quantity without a unit', { 'f.verifiedQuantity': '82' }, 'invalid_finding'],
    ['a category the API does not have', { 'f.category': 'weather' }, 'invalid_finding'],
    ['a severity the API does not have', { 'f.severity': 'critical' }, 'invalid_finding'],
    ['no note', { 'f.note': '' }, 'missing_fields'],
    ['a quantity that is not a decimal', { 'f.verifiedQuantity': 'lots', 'f.unit': 't' }, 'invalid_volume'],
  ])('refuses %s', (_, over, error) =>
    expect(readFinding(finding(over), 'f.')).toEqual({ ok: false, error }),
  );
  it('reads only its own prefix, so two forms on one page cannot mix', () => {
    expect(readFinding(form({ category: 'storage', severity: 'high', note: 'x' }), 'f.')).toEqual({
      ok: false,
      error: 'missing_fields',
    });
  });
});

describe('readEvidence', () => {
  const upload = (file: File | null, kind = 'photo') => {
    const f = form({ kind });
    if (file) f.set('file', file);
    return f;
  };
  it('reads a file and its kind', () => {
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'tickets.pdf', {
      type: 'application/pdf',
    });
    const parsed = readEvidence(upload(file, 'document'));
    expect(parsed.ok && [parsed.value.file.name, parsed.value.kind]).toEqual(['tickets.pdf', 'document']);
  });
  it.each([
    ['no file', null, 'photo', 'file_required'],
    ['an empty file', new File([], 'empty.pdf', { type: 'application/pdf' }), 'photo', 'file_required'],
    [
      'a file over 10 MB',
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' }),
      'photo',
      'file_too_large',
    ],
    [
      'a type the API refuses',
      new File(['x'], 'notes.docx', { type: 'application/msword' }),
      'photo',
      'file_type_not_allowed',
    ],
    [
      'a kind the API does not have',
      new File(['x'], 'a.png', { type: 'image/png' }),
      'selfie',
      'missing_fields',
    ],
  ])('refuses %s', (_, file, kind, error) =>
    expect(readEvidence(upload(file, kind))).toEqual({ ok: false, error }),
  );
});

describe('readShownFinding: the finding as the page showed it, verbatim', () => {
  it('keeps what the entry rules would refuse, since another client may have written it', () => {
    const shown = form({
      'e.category': 'storage',
      'e.severity': 'low',
      'e.note': 'Bags stacked.',
      'e.unit': 'bag',
      'e.declaredQuantity': '',
      'e.verifiedQuantity': '123456789012345',
      'e.condition': '',
    });
    expect(readShownFinding(shown, 'e.')).toEqual({
      ok: true,
      value: {
        category: 'storage',
        severity: 'low',
        note: 'Bags stacked.',
        declaredQuantity: null,
        verifiedQuantity: '123456789012345',
        unit: 'bag',
        condition: null,
      },
    });
  });
  it('is stale when the page sent no finding at all', () => {
    expect(readShownFinding(form({}), 'e.')).toEqual({ ok: false, error: 'stale_form' });
  });
});

describe('readAlert', () => {
  const alert = (over: Record<string, string> = {}) =>
    form({
      transactionId: 'tx-1',
      title: 'Permit lapsed',
      detail: 'Seen at the yard.',
      severity: 'high',
      ...over,
    });
  it('reads a manual alert', () => {
    expect(readAlert(alert())).toEqual({
      ok: true,
      value: { transactionId: 'tx-1', title: 'Permit lapsed', detail: 'Seen at the yard.', severity: 'high' },
    });
  });
  it.each([
    ['no title', { title: ' ' }, 'missing_fields'],
    ['no account of what was seen', { detail: '' }, 'missing_fields'],
    ['a severity the API does not have', { severity: 'low' }, 'missing_fields'],
    ['a title over 200 characters', { title: 'x'.repeat(201) }, 'too_long'],
  ])('refuses %s', (_, over, error) => expect(readAlert(alert(over))).toEqual({ ok: false, error }));
});

describe('readRecommendation: answering an alert', () => {
  it('carries the alert it answers, and nothing when there is none', () => {
    const base = {
      transactionId: 'tx-1',
      title: 'Reconcile',
      detail: 'Match receipts.',
      priority: 'high',
      responsible: 'prudent',
    };
    const linked = readRecommendation(form({ ...base, alertId: 'alert-1' }));
    expect(linked.ok && linked.value.alertId).toBe('alert-1');
    const plain = readRecommendation(form(base));
    expect(plain.ok && 'alertId' in plain.value).toBe(false);
  });
});

describe('readMilestone', () => {
  const base = { transactionId: 'tx-1', title: 'Procure 100 t', dueDate: '2027-01-31' };
  it('reads a procurement target as a canonical volume', () => {
    expect(readMilestone(form({ ...base, kind: 'procurement', targetVolume: '1,000.50' }))).toEqual({
      ok: true,
      value: { ...base, kind: 'procurement', targetVolume: '1000.5' },
    });
  });
  it('reads a repayment target in naira as kobo', () => {
    const r = readMilestone(form({ ...base, kind: 'repayment', targetAmount: '30,000,000' }));
    expect(r.ok && r.value.targetAmount).toBe('3000000000');
  });
  it('takes an activity with no target, and keeps a description', () => {
    expect(readMilestone(form({ ...base, kind: 'activity', description: ' Lease signed ' }))).toEqual({
      ok: true,
      value: { ...base, kind: 'activity', description: 'Lease signed' },
    });
  });
  it.each([
    ['a zero volume', { kind: 'procurement', targetVolume: '0.000' }, 'invalid_target'],
    ['no amount for a repayment', { kind: 'repayment' }, 'invalid_target'],
    [
      'an amount on a procurement milestone',
      { kind: 'procurement', targetVolume: '5', targetAmount: '1' },
      'target_not_applicable',
    ],
    ['a volume on an activity', { kind: 'activity', targetVolume: '5' }, 'target_not_applicable'],
    ['a kind the API does not have', { kind: 'visit' }, 'missing_fields'],
    ['no due date', { kind: 'activity', dueDate: '' }, 'missing_fields'],
  ])('refuses %s', (_, over, error) =>
    expect(readMilestone(form({ ...base, ...over }))).toEqual({ ok: false, error }),
  );
});

describe('readMilestoneRevision', () => {
  const shown = {
    title: 'Procure 100 t',
    dueDate: '2027-01-31',
    description: '',
    targetVolume: '100',
    'was.title': 'Procure 100 t',
    'was.dueDate': '2027-01-31',
    'was.description': '',
    'was.targetVolume': '100',
    'was.targetAmount': '',
    reason: 'Harvest late',
  };
  it('sends only what changed, with the reason', () => {
    expect(readMilestoneRevision(form({ ...shown, dueDate: '2027-02-28' }))).toEqual({
      ok: true,
      value: { dueDate: '2027-02-28', reason: 'Harvest late' },
    });
  });
  it('treats the same volume written differently as no change', () => {
    expect(readMilestoneRevision(form({ ...shown, targetVolume: '100.000' }))).toEqual({
      ok: false,
      error: 'nothing_changed',
    });
  });
  it('clears a description to null, and compares a repayment target in kobo', () => {
    const r = readMilestoneRevision(
      form({
        ...shown,
        'was.targetVolume': '',
        targetVolume: '',
        'was.targetAmount': '3000000000',
        targetAmount: '30,000,000',
        'was.description': 'Old',
        description: ' ',
      }),
    );
    expect(r).toEqual({ ok: true, value: { description: null, reason: 'Harvest late' } });
  });
  it('needs a reason, and a valid target when the kind has one', () => {
    expect(readMilestoneRevision(form({ ...shown, reason: ' ' }))).toEqual({
      ok: false,
      error: 'reason_required',
    });
    expect(readMilestoneRevision(form({ ...shown, targetVolume: '-3' }))).toEqual({
      ok: false,
      error: 'invalid_target',
    });
  });
});

describe('readConfirmation', () => {
  it('needs the cited report; the note is optional', () => {
    expect(readConfirmation(form({ reportId: 'r-1', note: '' }))).toEqual({
      ok: true,
      value: { reportId: 'r-1' },
    });
    expect(readConfirmation(form({ reportId: '' }))).toEqual({ ok: false, error: 'missing_fields' });
  });
});

describe('thresholdBps', () => {
  it('reads a percentage as basis points, up to 100 % and two decimals', () => {
    expect(thresholdBps('10')).toBe(1000);
    expect(thresholdBps('12.5 %')).toBe(1250);
    expect(thresholdBps('0')).toBe(0);
    expect(thresholdBps('100')).toBe(10_000);
    expect(thresholdBps('100.01')).toBeUndefined();
    expect(thresholdBps('1.234')).toBeUndefined();
    expect(thresholdBps('-5')).toBeUndefined();
    expect(thresholdBps('')).toBeUndefined();
  });
});

const terms = {
  commodity: 'Maize',
  unit: 'tonne',
  capitalDeployed: '50,000,000',
  expectedVolume: '120',
  procurementPrice: '350,000',
  projectedSalePrice: '420,000',
  startDate: '2027-01-01',
  maturityDate: '2027-06-30',
  threshold: '10',
};

describe('readNewTransaction', () => {
  const filled = {
    ...terms,
    reference: 'tx-kano-maize-01',
    investeeOrganizationId: 'org-e',
    investorOrganizationId: 'org-i',
    agreementReference: 'AGR-14',
  };
  it('reads naira into kobo, the threshold into basis points, and the reference in capitals', () => {
    expect(readNewTransaction(form(filled))).toEqual({
      ok: true,
      value: {
        reference: 'TX-KANO-MAIZE-01',
        investeeOrganizationId: 'org-e',
        investorOrganizationId: 'org-i',
        agreementReference: 'AGR-14',
        commodity: 'Maize',
        unit: 'tonne',
        capitalDeployed: '5000000000',
        expectedVolume: '120',
        procurementPrice: '35000000',
        projectedSalePrice: '42000000',
        startDate: '2027-01-01',
        maturityDate: '2027-06-30',
        deviationThresholdBps: 1000,
      },
    });
  });
  it('says which part is wrong', () => {
    const r = (over: Record<string, string>) => readNewTransaction(form({ ...filled, ...over }));
    expect(r({ reference: 'TX KANO' })).toEqual({ ok: false, error: 'invalid_reference' });
    expect(r({ investorOrganizationId: '' })).toEqual({ ok: false, error: 'missing_fields' });
    expect(r({ capitalDeployed: '0' })).toEqual({ ok: false, error: 'invalid_amount' });
    expect(r({ expectedVolume: 'lots' })).toEqual({ ok: false, error: 'invalid_volume' });
    expect(r({ threshold: '150' })).toEqual({ ok: false, error: 'invalid_threshold' });
    expect(r({ maturityDate: '2026-12-31' })).toEqual({ ok: false, error: 'maturity_before_start' });
    expect(r({ startDate: '2027-02-30' })).toEqual({ ok: false, error: 'missing_fields' });
  });
});

describe('readTermChange', () => {
  const shown = {
    ...terms,
    'was.commodity': 'Maize',
    'was.unit': 'tonne',
    'was.capitalDeployed': '5000000000',
    'was.expectedVolume': '120.000',
    'was.procurementPrice': '35000000',
    'was.projectedSalePrice': '42000000',
    'was.startDate': '2027-01-01',
    'was.maturityDate': '2027-06-30',
    'was.deviationThresholdBps': '1000',
  };
  it('sends only the terms that changed, compared by value', () => {
    expect(
      readTermChange(
        form({ ...shown, kind: 'correction', reason: 'Typo', threshold: '15', expectedVolume: '120.0' }),
      ),
    ).toEqual({
      ok: true,
      value: { kind: 'correction', reason: 'Typo', changes: { deviationThresholdBps: 1500 } },
    });
    expect(
      readTermChange(
        form({
          ...shown,
          kind: 'amendment',
          amendmentReference: 'VAR-2',
          effectiveDate: '2027-03-01',
          capitalDeployed: '60,000,000',
          maturityDate: '2027-09-30',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        kind: 'amendment',
        amendmentReference: 'VAR-2',
        effectiveDate: '2027-03-01',
        changes: { capitalDeployed: '6000000000', maturityDate: '2027-09-30' },
      },
    });
  });
  it('refuses no change, a correction without its reason, and an amendment without its agreement', () => {
    expect(readTermChange(form({ ...shown, kind: 'correction', reason: 'x' }))).toEqual({
      ok: false,
      error: 'nothing_changed',
    });
    expect(readTermChange(form({ ...shown, kind: 'correction', threshold: '20' }))).toEqual({
      ok: false,
      error: 'reason_required',
    });
    expect(
      readTermChange(form({ ...shown, kind: 'amendment', threshold: '20', effectiveDate: '2027-03-01' })),
    ).toEqual({
      ok: false,
      error: 'amendment_details_required',
    });
    expect(readTermChange(form({ ...shown, kind: 'transfer', threshold: '20', reason: 'x' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    });
  });
});

describe('readReversal', () => {
  it('needs its own reference and a reason', () => {
    const base = { transactionId: 'tx-1', repaymentId: 'r-1', reference: 'REV-1', reason: 'Wrong account' };
    expect(readReversal(form(base))).toEqual({ ok: true, value: base });
    expect(readReversal(form({ ...base, reason: ' ' }))).toEqual({ ok: false, error: 'reason_required' });
    expect(readReversal(form({ ...base, reference: '' }))).toEqual({ ok: false, error: 'missing_fields' });
  });
});

describe('readCommodities', () => {
  it('splits on commas and drops blanks; refuses more than 20 or one over 60 characters', () => {
    expect(readCommodities(' Maize, soybeans ,, ')).toEqual(['Maize', 'soybeans']);
    expect(readCommodities('')).toEqual([]);
    expect(readCommodities(Array.from({ length: 21 }, (_, i) => `c${i}`).join(','))).toBeUndefined();
    expect(readCommodities('x'.repeat(61))).toBeUndefined();
  });
});

describe('readNewOrganization', () => {
  it('sends only what was given; commodities only for an investee; the duplicate tick as a boolean', () => {
    expect(
      readNewOrganization(
        form({
          type: 'investee',
          name: 'Kano Grains',
          registrationType: 'RC',
          registrationNumber: '1234567',
          commodities: 'Maize',
          email: '',
          confirmDuplicate: 'yes',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        type: 'investee',
        name: 'Kano Grains',
        registrationType: 'RC',
        registrationNumber: '1234567',
        commodities: ['Maize'],
        confirmDuplicate: true,
      },
    });
    expect(
      readNewOrganization(
        form({ type: 'investor', name: 'Fund', commodities: 'Maize', phone: '+234 803 000 0000' }),
      ),
    ).toEqual({
      ok: true,
      value: {
        type: 'investor',
        name: 'Fund',
        contact: { phone: '+234 803 000 0000' },
        confirmDuplicate: false,
      },
    });
  });
  it('says which field is wrong', () => {
    expect(readNewOrganization(form({ type: 'prudent', name: 'X' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    });
    expect(readNewOrganization(form({ type: 'investor', name: '' }))).toEqual({
      ok: false,
      error: 'missing_fields',
    });
    expect(readNewOrganization(form({ type: 'investor', name: 'X', email: 'nope' }))).toEqual({
      ok: false,
      error: 'invalid_email',
    });
    expect(readNewOrganization(form({ type: 'investor', name: 'X', phone: 'call me' }))).toEqual({
      ok: false,
      error: 'invalid_phone',
    });
    expect(readNewOrganization(form({ type: 'investee', name: 'X', registrationType: 'XX' }))).toEqual({
      ok: false,
      error: 'registration_invalid',
    });
  });
});

describe('readOrganizationChange', () => {
  const shown = {
    'was.type': 'investee',
    'was.name': 'Kano Grains',
    'was.tradingName': 'KG',
    'was.registrationType': 'RC',
    'was.registrationNumber': '1234567',
    'was.taxId': '',
    'was.address': '1 Road',
    'was.contactName': '',
    'was.email': 'a@kg.ng',
    'was.phone': '',
    'was.commodities': 'Maize',
    name: 'Kano Grains',
    tradingName: 'KG',
    registrationType: 'RC',
    registrationNumber: '1234567',
    taxId: '',
    address: '1 Road',
    contactName: '',
    email: 'a@kg.ng',
    phone: '',
    commodities: 'Maize',
    reason: 'Updated from the CAC record',
  };
  it('sends only what changed; an emptied field clears; a registration goes as a pair', () => {
    expect(
      readOrganizationChange(
        form({ ...shown, tradingName: '', registrationNumber: '7654321', commodities: 'Maize, sorghum' }),
      ),
    ).toEqual({
      ok: true,
      value: {
        reason: 'Updated from the CAC record',
        tradingName: null,
        registrationType: 'RC',
        registrationNumber: '7654321',
        commodities: ['Maize', 'sorghum'],
      },
    });
    expect(readOrganizationChange(form({ ...shown, email: '' }))).toEqual({
      ok: true,
      value: { reason: 'Updated from the CAC record', contact: { email: null } },
    });
  });
  it('refuses no change and a change without a reason', () => {
    expect(readOrganizationChange(form(shown))).toEqual({ ok: false, error: 'nothing_changed' });
    expect(readOrganizationChange(form({ ...shown, name: 'New', reason: '' }))).toEqual({
      ok: false,
      error: 'reason_required',
    });
  });
});

describe('readInvitation and readRoleChange', () => {
  it('needs a known role, a name and a real email', () => {
    const base = { email: 'ada@prudent.ng', name: 'Ada', organizationId: 'o-1', role: 'prudent_analyst' };
    expect(readInvitation(form(base))).toEqual({ ok: true, value: base });
    expect(readInvitation(form({ ...base, role: 'owner' }))).toEqual({ ok: false, error: 'missing_fields' });
    expect(readInvitation(form({ ...base, email: 'ada' }))).toEqual({ ok: false, error: 'invalid_email' });
    const change = { membershipId: 'm-1', role: 'prudent_verifier', reason: 'Moved to review' };
    expect(readRoleChange(form(change))).toEqual({ ok: true, value: change });
    expect(readRoleChange(form({ ...change, reason: ' ' }))).toEqual({ ok: false, error: 'reason_required' });
  });
});
