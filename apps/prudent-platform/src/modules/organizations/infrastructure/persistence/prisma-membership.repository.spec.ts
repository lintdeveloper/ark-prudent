import { describe, expect, it } from 'vitest';
import { isLastAdminRefusal } from './prisma-membership.repository';

/** Captured from a real refusal: Prisma 7 + pg adapter, a trigger's RAISE ... check_violation. */
const refusal = (originalMessage: string, originalCode = '23514') => ({
  code: 'P2010',
  meta: {
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { originalCode, originalMessage, kind: 'postgres', code: originalCode, severity: 'ERROR' },
    },
  },
});

describe('isLastAdminRefusal', () => {
  it('recognises the database refusing to remove the last administrator', () => {
    expect(
      isLastAdminRefusal(refusal('the last active Prudent administrator cannot be removed or demoted')),
    ).toBe(true);
  });

  it('leaves every other failure alone, so it is not mistaken for a 409', () => {
    expect(isLastAdminRefusal(refusal('an ended membership never changes; invite the person again'))).toBe(
      false,
    );
    expect(isLastAdminRefusal(refusal('the last active Prudent administrator', '23505'))).toBe(false);
    expect(isLastAdminRefusal(new Error('the last active Prudent administrator'))).toBe(false);
    expect(isLastAdminRefusal(undefined)).toBe(false);
  });
});
