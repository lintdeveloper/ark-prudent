import { describe, expect, it } from 'vitest';
import {
  MEMORY_TTL_MS,
  type FieldLike,
  followingMin,
  formSignature,
  isRememberable,
  memoryKey,
  parseRemembered,
  restore,
  snapshot,
} from './form-memory.js';

const NOW = 1_800_000_000_000;
const field = (name: string, value: string, type = 'text', checked?: boolean): FieldLike =>
  checked === undefined ? { name, value, type } : { name, value, type, checked };

/** The "Open a transaction" form as a person left it when the date was refused. */
const typed = (): FieldLike[] => [
  field('$ACTION_ID_abc', '', 'hidden'),
  field('back', '/transactions/new', 'hidden'),
  field('investeeOrganizationId', 'org-horizon', 'select-one'),
  field('investorOrganizationId', 'org-investor-b', 'select-one'),
  field('reference', 'TX-HORIZON-SOY-02'),
  field('agreementReference', 'AGR-2026-0004'),
  field('capitalDeployed', '25,000,000'),
  field('startDate', '2026-12-28', 'date'),
  field('maturityDate', '2026-12-01', 'date'),
  field('notes', 'Eight tonnes in transit', 'textarea'),
];

/** The same form as the page renders it again: hidden fields set by the server, the rest at defaults. */
const fresh = (): FieldLike[] => [
  field('$ACTION_ID_abc', '', 'hidden'),
  field('back', '/transactions/new', 'hidden'),
  field('investeeOrganizationId', '', 'select-one'),
  field('investorOrganizationId', '', 'select-one'),
  field('reference', ''),
  field('agreementReference', ''),
  field('capitalDeployed', ''),
  field('startDate', '2026-12-27', 'date'),
  field('maturityDate', '', 'date'),
  field('notes', '', 'textarea'),
];

describe('form memory: a refused form comes back as it was typed', () => {
  it('puts every typed value back into the re-rendered form, selects and dates included', () => {
    const kept = snapshot('/transactions/new', typed(), NOW);
    const page = fresh();
    expect(restore(kept, page)).toBe(8);
    const value = (name: string) => page.find((f) => f.name === name)!.value;
    expect(value('investeeOrganizationId')).toBe('org-horizon');
    expect(value('investorOrganizationId')).toBe('org-investor-b');
    expect(value('reference')).toBe('TX-HORIZON-SOY-02');
    expect(value('capitalDeployed')).toBe('25,000,000');
    expect(value('startDate')).toBe('2026-12-28');
    expect(value('maturityDate')).toBe('2026-12-01');
    expect(value('notes')).toBe('Eight tonnes in transit');
  });

  it('never keeps a hidden field, the return path, the action id, a password or a token', () => {
    const kept = snapshot(
      '/sign-in',
      [
        ...typed(),
        field('password', 'correct horse battery', 'password'),
        field('token', 'abc123def456ghi7'),
      ],
      NOW,
    );
    const names = kept.fields.map((f) => f.name);
    expect(names).not.toContain('back');
    expect(names).not.toContain('$ACTION_ID_abc');
    expect(names).not.toContain('password');
    expect(names).not.toContain('token');
    expect(JSON.stringify(kept)).not.toContain('correct horse');
    expect(names).toContain('reference');
  });

  it('fills only the form that was submitted, never a sibling sharing a field name', () => {
    // A transaction page: a refused repayment, beside the reversal forms of two earlier repayments.
    const repayment = (reference: string): FieldLike[] => [
      field('back', '/transactions/t1', 'hidden'),
      field('transactionId', 't1', 'hidden'),
      field('reference', reference),
      field('amount', '5,000,000'),
    ];
    const reversal = (repaymentId: string): FieldLike[] => [
      field('back', '/transactions/t1', 'hidden'),
      field('transactionId', 't1', 'hidden'),
      field('repaymentId', repaymentId, 'hidden'),
      field('reference', `REV-${repaymentId}`),
      field('reason', ''),
    ];
    const kept = snapshot('/transactions/t1', repayment('RPY-0042'), NOW);
    const [first, second, again] = [reversal('r1'), reversal('r2'), repayment('')];
    expect(restore(kept, first)).toBe(0);
    expect(restore(kept, second)).toBe(0);
    expect(first.find((f) => f.name === 'reference')!.value).toBe('REV-r1');
    expect(restore(kept, again)).toBe(1);
    expect(again.find((f) => f.name === 'reference')!.value).toBe('RPY-0042');
    // Two reversal forms differ only in a hidden id, and that is enough to tell them apart.
    expect(formSignature(reversal('r1'))).not.toBe(formSignature(reversal('r2')));
  });

  it('leaves the server-rendered hidden fields alone when it restores', () => {
    const kept = snapshot('/transactions/new', typed(), NOW);
    kept.fields.push({ name: 'back', value: '/evil' });
    const page = fresh();
    restore(kept, page);
    expect(page.find((f) => f.name === 'back')!.value).toBe('/transactions/new');
  });

  it('fills a repeated name in page order, and a checkbox by its own value', () => {
    const kept = snapshot(
      '/reports/r1/edit',
      [
        field('visitDate', '2026-12-02', 'date'),
        field('visitDate', '2026-12-09', 'date'),
        field('visitDate', '', 'date'),
        field('issuesFound', 'yes', 'checkbox', true),
        field('issuesFound', 'no', 'checkbox', false),
      ],
      NOW,
    );
    const page = [
      field('visitDate', '', 'date'),
      field('visitDate', '', 'date'),
      field('visitDate', '', 'date'),
      field('issuesFound', 'yes', 'checkbox', false),
      field('issuesFound', 'no', 'checkbox', true),
    ];
    restore(kept, page);
    expect(page.map((f) => f.value).slice(0, 3)).toEqual(['2026-12-02', '2026-12-09', '']);
    expect(page.slice(3).map((f) => f.checked)).toEqual([true, false]);
  });

  it('is kept per page, so one form never fills another', () => {
    expect(memoryKey('/transactions/new?error=maturity_before_start')).toBe(memoryKey('/transactions/new'));
    const raw = JSON.stringify(snapshot('/transactions/new', typed(), NOW));
    expect(parseRemembered(raw, '/transactions/new', NOW + 1000)).toBeDefined();
    expect(parseRemembered(raw, '/reports/new', NOW + 1000)).toBeUndefined();
  });

  it('forgets a stale, future-dated or malformed entry', () => {
    const raw = JSON.stringify(snapshot('/transactions/new', typed(), NOW));
    expect(parseRemembered(raw, '/transactions/new', NOW + MEMORY_TTL_MS + 1)).toBeUndefined();
    expect(parseRemembered(raw, '/transactions/new', NOW - 1)).toBeUndefined();
    expect(parseRemembered('{not json', '/transactions/new', NOW)).toBeUndefined();
    expect(parseRemembered('{"fields":"x","at":1}', '/transactions/new', NOW)).toBeUndefined();
    expect(
      parseRemembered('{"path":"/transactions/new","fields":[],"at":1}', '/transactions/new', 2),
    ).toBeUndefined();
    expect(parseRemembered(null, '/transactions/new', NOW)).toBeUndefined();
  });

  it.each([
    ['reference', 'text', true],
    ['capitalDeployed', 'text', true],
    ['startDate', 'date', true],
    ['back', 'hidden', false],
    ['id', 'hidden', false],
    ['evidence', 'file', false],
    ['password', 'password', false],
    ['newPassword', 'text', false],
    ['token', 'text', false],
    ['$ACTION_REF_1', 'text', false],
  ])('%s (%s) is kept: %s', (name, type, kept) => expect(isRememberable(name, type)).toBe(kept));
});

describe('an end date follows its start', () => {
  it('takes the start date as its earliest, and nothing while the start is empty or partial', () => {
    expect(followingMin('2026-12-28')).toBe('2026-12-28');
    expect(followingMin('')).toBeUndefined();
    expect(followingMin('2026-12')).toBeUndefined();
  });
});
