import { ERROR_CODES } from '@ark-prudent/contracts';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActionResult, PortalData } from '../types.js';
import { demoData } from './book.js';
import { LOCK_STALE_MS, demoViewer } from './store.js';

/**
 * The sample book, driven as each person. It stands in for the API until integration, so it must
 * refuse what the API refuses, with the API's codes, and show each person only their own book.
 * Each test gets a fresh book file.
 */

const dir = mkdtempSync(join(tmpdir(), 'portal-kit-demo-'));
let n = 0;
beforeEach(() => {
  process.env.PORTAL_DEMO_BOOK = join(dir, `book-${++n}.json`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const as = (key: string): PortalData => {
  const viewer = demoViewer(key);
  if (!viewer) throw new Error(`no sample person ${key}`);
  return demoData(viewer);
};

/** Change the book on disk, as another portal process would; the store notices by mtime. */
type Book = {
  people: { key: string; name: string }[];
  txs: { id: string; closed: boolean }[];
  repayments: Record<string, unknown>[];
};
function editBook(change: (book: Book) => void) {
  as('admin'); // make sure the file exists
  const path = process.env.PORTAL_DEMO_BOOK!;
  const book = JSON.parse(readFileSync(path, 'utf8')) as Book;
  change(book);
  writeFileSync(path, JSON.stringify(book));
  const later = new Date(Date.now() + 5_000);
  utimesSync(path, later, later);
}

const refused = (r: ActionResult) => (r.ok ? 'ok' : r.error);

describe('who sees what', () => {
  it('Prudent sees the whole book', async () => {
    expect((await as('admin').transactions()).map((t) => t.id).sort()).toEqual([
      'tx-alpha-sesame',
      'tx-horizon-soybeans',
      'tx-meridian-lithium',
    ]);
  });

  it('an investor sees only the transactions they funded', async () => {
    expect((await as('investor-a').transactions()).map((t) => t.id).sort()).toEqual([
      'tx-alpha-sesame',
      'tx-horizon-soybeans',
    ]);
    expect((await as('investor-b').transactions()).map((t) => t.id)).toEqual(['tx-meridian-lithium']);
  });

  it('an investee sees only their own transaction, and nothing of another’s by id', async () => {
    const alpha = as('alpha-user');
    expect((await alpha.transactions()).map((t) => t.id)).toEqual(['tx-alpha-sesame']);
    expect(await alpha.transaction('tx-horizon-soybeans')).toBeUndefined();
    expect(await alpha.market('tx-horizon-soybeans')).toBeUndefined();
    expect(await alpha.alerts({ transactionId: 'tx-horizon-soybeans' })).toEqual([]);
    expect(await alpha.milestones({ transactionId: 'tx-horizon-soybeans' })).toEqual([]);
  });

  it('the parties never see a draft or a submitted report, even by id', async () => {
    const investor = as('investor-a');
    expect(
      (await investor.reports()).every((r) => r.status === 'published' || r.status === 'superseded'),
    ).toBe(true);
    expect(await investor.report('rep-0004')).toBeUndefined(); // draft, on their own transaction
    expect(await investor.report('rep-0005')).toBeUndefined(); // submitted, on their own transaction
  });

  it('the parties never see Prudent’s internal working steps in activity', async () => {
    const texts = (await as('investor-a').activity()).map((a) => a.text);
    expect(texts.some((t) => /^(Submitted|Drafted|Returned)/.test(t))).toBe(false);
    expect((await as('admin').activity()).some((a) => a.text.startsWith('Submitted'))).toBe(true);
  });

  it('a portfolio sums only the reader’s own transactions', async () => {
    const p = await as('investor-b').portfolio();
    expect(p.transactionCount).toBe(1);
    expect(p.outstandingPrincipal).toBe((await as('investor-b').transactions())[0]!.outstandingPrincipal);
  });

  it('a suspended person cannot sign in as anyone', () => expect(demoViewer('alpha-2')).toBeUndefined());
});

describe('refusals, with the API’s codes', () => {
  it('no party can act on Prudent’s records: the record is not there for them', async () => {
    expect(refused(await as('investor-a').publishReport('rep-0005', false))).toBe('not_found');
    expect(refused(await as('alpha-user').resolveAlert('al-1', 'done'))).toBe('not_found');
    expect(refused(await as('alpha-user').completeRecommendation('rec-1', 'done'))).toBe('not_found');
    expect(
      refused(
        await as('investor-a').recordRepayment('tx-alpha-sesame', {
          reference: 'X',
          amount: '100',
          receivedOn: '2026-12-20',
        }),
      ),
    ).toBe('not_found');
  });

  it('a verifier prepares nothing: no drafts, repayments or recommendations', async () => {
    const v = as('verifier');
    expect(
      refused(
        await v.createReport({
          transactionId: 'tx-alpha-sesame',
          visitDate: '2026-12-20',
          siteLocation: 'Kano warehouse',
          verifiedVolume: 1,
          summary: 'x',
        }),
      ),
    ).toBe('forbidden');
    expect(
      refused(
        await v.recordRepayment('tx-alpha-sesame', {
          reference: 'R-V',
          amount: '100',
          receivedOn: '2026-12-20',
        }),
      ),
    ).toBe('forbidden');
    expect(
      refused(
        await v.addRecommendation('tx-alpha-sesame', {
          title: 't',
          detail: '',
          priority: 'low',
          responsible: 'investee',
        }),
      ),
    ).toBe('forbidden');
    expect(refused(await v.completeRecommendation('rec-1', 'seen'))).toBe('forbidden');
  });

  it('an analyst checks nothing: no publishing or returning', async () => {
    expect(refused(await as('analyst').publishReport('rep-0006', false))).toBe('forbidden');
    expect(refused(await as('analyst').returnReport('rep-0006', 'fix'))).toBe('forbidden');
  });

  it('an analyst records a repayment, as the API allows', async () => {
    expect(
      await as('analyst').recordRepayment('tx-alpha-sesame', {
        reference: 'RCPT-AN-1',
        amount: '100000',
        receivedOn: '2026-12-20',
      }),
    ).toEqual({ ok: true, notice: 'repayment_recorded' });
  });

  it('the same repayment sent twice is a replay, recorded once, as the API answers it', async () => {
    const admin = as('admin');
    const r = { reference: 'RCPT-DUP', amount: '100000', receivedOn: '2026-12-20' };
    expect(await admin.recordRepayment('tx-alpha-sesame', r)).toEqual({
      ok: true,
      notice: 'repayment_recorded',
    });
    expect(await admin.recordRepayment('tx-alpha-sesame', r)).toEqual({
      ok: true,
      notice: 'repayment_recorded',
    });
    const refs = (await as('admin').transaction('tx-alpha-sesame'))!.repayments.map((x) => x.reference);
    expect(refs.filter((x) => x === 'RCPT-DUP')).toHaveLength(1);
  });

  it('a reference reused with a different amount or date is refused', async () => {
    const admin = as('admin');
    const r = { reference: 'RCPT-DUP', amount: '100000', receivedOn: '2026-12-20' };
    expect((await admin.recordRepayment('tx-alpha-sesame', r)).ok).toBe(true);
    expect(refused(await admin.recordRepayment('tx-alpha-sesame', { ...r, amount: '100001' }))).toBe(
      'reference_taken',
    );
    expect(refused(await admin.recordRepayment('tx-alpha-sesame', { ...r, receivedOn: '2026-12-21' }))).toBe(
      'reference_taken',
    );
  });

  it('a repayment cannot exceed what is outstanding', async () => {
    const outstanding = (await as('admin').transaction('tx-alpha-sesame'))!.outstandingPrincipal;
    const tooMuch = (BigInt(outstanding) + 1n).toString();
    expect(
      refused(
        await as('admin').recordRepayment('tx-alpha-sesame', {
          reference: 'R-BIG',
          amount: tooMuch,
          receivedOn: '2026-12-20',
        }),
      ),
    ).toBe('repayment_exceeds_outstanding');
  });

  it('nothing new is recorded on a closed transaction: report, repayment or recommendation', async () => {
    editBook((b) => {
      b.txs.find((t) => t.id === 'tx-alpha-sesame')!.closed = true;
    });
    const admin = as('admin');
    expect(
      refused(
        await admin.createReport({
          transactionId: 'tx-alpha-sesame',
          visitDate: '2026-12-20',
          siteLocation: 'Kano warehouse',
          verifiedVolume: 1,
          summary: 'x',
        }),
      ),
    ).toBe('transaction_closed');
    expect(
      refused(
        await admin.recordRepayment('tx-alpha-sesame', {
          reference: 'R-C',
          amount: '100',
          receivedOn: '2026-12-20',
        }),
      ),
    ).toBe('transaction_closed');
    expect(
      refused(
        await admin.addRecommendation('tx-alpha-sesame', {
          title: 't',
          detail: '',
          priority: 'low',
          responsible: 'investee',
        }),
      ),
    ).toBe('transaction_closed');
  });

  it('a closed recommendation cannot be closed again', async () => {
    expect((await as('admin').completeRecommendation('rec-1', 'Signed count seen.')).ok).toBe(true);
    expect(refused(await as('admin').completeRecommendation('rec-1', 'again'))).toBe(
      'recommendation_not_open',
    );
    expect((await as('admin').recommendations()).find((r) => r.id === 'rec-1')?.closureNote).toBe(
      'Signed count seen.',
    );
  });

  it('a report moves draft → submitted → published, each step only once', async () => {
    expect(refused(await as('analyst').submitReport('rep-0005'))).toBe('report_not_editable'); // already submitted
    expect((await as('analyst').submitReport('rep-0004')).ok).toBe(true);
    expect((await as('verifier').publishReport('rep-0004', false)).ok).toBe(true);
    expect(refused(await as('verifier').publishReport('rep-0004', false))).toBe('report_not_submitted');
  });

  it('every refusal the sample book gives is an API error code', async () => {
    const codes = new Set<string>(ERROR_CODES);
    const results = [
      await as('verifier').recordRepayment('tx-alpha-sesame', {
        reference: 'Z',
        amount: '1',
        receivedOn: '2026-12-20',
      }),
      await as('analyst').submitReport('rep-0005'),
      await as('admin').completeRecommendation('rec-3', 'x'),
      await as('alpha-user').publishReport('rep-0005', false),
    ];
    for (const r of results) expect(!r.ok && codes.has(r.error), refused(r)).toBe(true);
  });
});

describe('the latest verified figures', () => {
  it('two reports published the same day: the one published later is the current one', async () => {
    // rep-0005 (horizon) is published today; a second report for horizon is then drafted, submitted
    // and published today too. Both carry the same publication date.
    expect((await as('verifier').publishReport('rep-0005', false)).ok).toBe(true);
    const created = await as('analyst').createReport({
      transactionId: 'tx-horizon-soybeans',
      visitDate: '2026-12-26',
      siteLocation: 'Kano warehouse',
      verifiedVolume: 777,
      summary: 'Second visit today.',
    });
    expect(created.ok).toBe(true);
    const fresh = (await as('admin').reports({ transactionId: 'tx-horizon-soybeans', status: 'draft' }))[0]!;
    expect((await as('analyst').submitReport(fresh.id)).ok).toBe(true);
    expect((await as('verifier').publishReport(fresh.id, false)).ok).toBe(true);

    const verified = (await as('admin').transaction('tx-horizon-soybeans'))!.verified!;
    expect(verified.report.id).toBe(fresh.id);
    expect(verified.verifiedVolume).toBe(777);
  });
});

describe('maker-checker, by person not by name', () => {
  it('a contributor cannot publish their own report', async () => {
    // rep-0006 was worked on by the analyst and the admin.
    expect(refused(await as('admin').publishReport('rep-0006', false))).toBe('maker_checker_required');
    expect(refused(await as('admin').returnReport('rep-0006', 'fix'))).toBe('maker_checker_required');
  });

  it('still refuses after the contributor’s display name changes', async () => {
    editBook((b) => {
      b.people.find((p) => p.key === 'admin')!.name = 'Renamed Administrator';
    });
    expect(refused(await as('admin').publishReport('rep-0006', false))).toBe('maker_checker_required');
  });

  it('does not refuse a different person who happens to share a contributor’s name', async () => {
    editBook((b) => {
      b.people.find((p) => p.key === 'verifier')!.name = 'Prudent Analyst';
    });
    // rep-0005 was worked on by the analyst only; this verifier merely shares the name.
    expect((await as('verifier').publishReport('rep-0005', false)).ok).toBe(true);
  });

  it('submitting makes the submitter a contributor, so they cannot then verify it', async () => {
    expect((await as('admin').submitReport('rep-0004')).ok).toBe(true);
    expect(refused(await as('admin').publishReport('rep-0004', false))).toBe('maker_checker_required');
    expect((await as('verifier').publishReport('rep-0004', false)).ok).toBe(true);
  });
});

describe('several portals writing one book', () => {
  it('an action works on the latest book, so it does not undo another portal’s change', async () => {
    // A page is open in this portal; meanwhile ANOTHER portal process writes the shared file.
    const admin = as('admin');
    editBook((b) => {
      b.repayments.push({ ...b.repayments[0], id: 'rp-elsewhere', reference: 'RCPT-ELSEWHERE' });
    });
    expect(
      (
        await admin.recordRepayment('tx-alpha-sesame', {
          reference: 'RCPT-HERE',
          amount: '100000',
          receivedOn: '2026-12-20',
        })
      ).ok,
    ).toBe(true);
    const refs = (await as('admin').transaction('tx-alpha-sesame'))!.repayments.map((r) => r.reference);
    expect(refs).toEqual(expect.arrayContaining(['RCPT-ELSEWHERE', 'RCPT-HERE']));
  });

  it('actions started at the same moment each keep their change', async () => {
    // Separate processes in life; here, actions started together, each re-reading and saving the
    // book. Without the lock they read the same book and each later save drops the earlier change.
    const admin = as('admin');
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, k) =>
        admin.recordRepayment('tx-alpha-sesame', {
          reference: `RCPT-RACE-${k}`,
          amount: '1000',
          receivedOn: '2026-12-20',
        }),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const refs = (await as('admin').transaction('tx-alpha-sesame'))!.repayments.map((r) => r.reference);
    expect(refs.filter((r) => r.startsWith('RCPT-RACE-'))).toHaveLength(8);
  });

  it('breaks a lock left behind by a portal that died holding it', async () => {
    as('admin');
    const lock = `${process.env.PORTAL_DEMO_BOOK!}.lock`;
    writeFileSync(lock, '');
    const old = new Date(Date.now() - LOCK_STALE_MS - 1_000);
    utimesSync(lock, old, old);
    const r = await as('admin').recordRepayment('tx-alpha-sesame', {
      reference: 'RCPT-AFTER-CRASH',
      amount: '1000',
      receivedOn: '2026-12-20',
    });
    expect(r.ok).toBe(true);
  });
});

describe('a book saved in another shape', () => {
  it('is replaced by a fresh seed instead of being read as this one', async () => {
    // A book written before reports followed the API: no version, a report with the old fields.
    const path = process.env.PORTAL_DEMO_BOOK!;
    as('admin');
    const old = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> & {
      reports: Record<string, unknown>[];
    };
    delete old.version;
    old.reports = old.reports.map(({ visitDates: _v, siteLocation: _s, ...r }) => ({
      ...r,
      visitDate: '2026-11-24',
    }));
    writeFileSync(path, JSON.stringify(old));
    const later = new Date(Date.now() + 5_000);
    utimesSync(path, later, later);

    const reports = await as('admin').reports();
    expect(reports.length).toBeGreaterThan(0);
    for (const r of reports) expect(Array.isArray(r.visitDates), r.reference).toBe(true);
    expect((JSON.parse(readFileSync(path, 'utf8')) as { version?: number }).version).toBe(2);
  });
});

describe('an alert back within threshold, as the API (RiskAlert.observe)', () => {
  it('clears when a report comes back within it, stops counting as open, and reopens on a new breach', async () => {
    const openOnAlpha = async () =>
      (await as('admin').transactions()).find((t) => t.id === 'tx-alpha-sesame')!.openAlerts;
    expect(await openOnAlpha()).toBe(1);

    // rep-0004: 92 t of 100 t, 8 % short against a 10 % threshold.
    expect((await as('analyst').submitReport('rep-0004')).ok).toBe(true);
    expect((await as('verifier').publishReport('rep-0004', false)).ok).toBe(true);
    const cleared = (await as('admin').alerts({ transactionId: 'tx-alpha-sesame' })).find(
      (a) => a.rule === 'procurement_shortfall',
    )!;
    expect(cleared.status).toBe('cleared');
    expect(await openOnAlpha()).toBe(0);
    // Cleared is not closed: Prudent may still resolve it.
    expect((await as('admin').resolveAlert(cleared.id, 'Back on volume')).ok).toBe(true);
  });

  it('reopens a cleared alert when a later report breaches again', async () => {
    expect((await as('analyst').submitReport('rep-0004')).ok).toBe(true);
    expect((await as('verifier').publishReport('rep-0004', false)).ok).toBe(true);
    const created = await as('analyst').createReport({
      transactionId: 'tx-alpha-sesame',
      visitDate: '2026-12-26',
      siteLocation: 'Kano warehouse',
      verifiedVolume: 70,
      summary: 'Stock sold before procurement finished.',
    });
    expect((await as('analyst').submitReport(created.id!)).ok).toBe(true);
    expect((await as('verifier').publishReport(created.id!, true)).ok).toBe(true);
    const alerts = (await as('admin').alerts({ transactionId: 'tx-alpha-sesame' })).filter(
      (a) => a.rule === 'procurement_shortfall',
    );
    expect(alerts.map((a) => a.status)).toEqual(['open']);
  });
});
