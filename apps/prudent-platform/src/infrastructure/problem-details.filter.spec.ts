import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ProblemException, toProblem } from './problem-details.filter';

describe('toProblem', () => {
  it('maps framework exceptions to stable codes', () => {
    expect(toProblem(new NotFoundException(), '/x', 'c1')).toMatchObject({
      status: 404,
      code: 'not_found',
      correlationId: 'c1',
    });
    expect(toProblem(new ForbiddenException(), '/x')).toMatchObject({ status: 403, code: 'forbidden' });
  });

  it('keeps an explicit problem code', () => {
    expect(toProblem(new ProblemException(422, 'idempotency_key_reused', 'Key reused'), '/x')).toMatchObject({
      status: 422,
      code: 'idempotency_key_reused',
      title: 'Key reused',
    });
  });

  it('never leaks an internal error message', () => {
    const p = toProblem(new Error('relation "secret_table" does not exist'), '/x');
    expect(p).toMatchObject({ status: 500, code: 'internal_error', title: 'Internal Server Error' });
    expect(JSON.stringify(p)).not.toContain('secret_table');
  });
});
