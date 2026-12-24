import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ApiErrorSchema } from '@ark-prudent/contracts';
import { describe, expect, it } from 'vitest';
import { toApiError } from './api-error.filter';
import { ApiException } from './api-exception';

describe('toApiError', () => {
  it('takes the HTTP status from the catalogue, so one code always means one status', () => {
    const { status, body } = toApiError(new ApiException('invalid_credentials'), 'r1');
    expect(status).toBe(401);
    expect(body).toEqual({
      status: false,
      message: 'Email or password is incorrect.',
      code: 'invalid_credentials',
      requestId: 'r1',
    });
    expect(ApiErrorSchema.parse(body)).toEqual(body);
  });

  it('carries fields, meta and retryable when present', () => {
    const { status, body } = toApiError(
      new ApiException('too_many_requests', { meta: { retryAfterSeconds: 12 } }),
      'r2',
    );
    expect(status).toBe(429);
    expect(body).toMatchObject({
      code: 'too_many_requests',
      retryable: true,
      meta: { retryAfterSeconds: 12 },
    });
  });

  it('maps framework exceptions to catalogue codes and replaces their wording', () => {
    expect(toApiError(new NotFoundException('Cannot GET /v1/secret'), 'r').body).toMatchObject({
      code: 'not_found',
      message: 'Not found.',
    });
    expect(toApiError(new ForbiddenException(), 'r').status).toBe(403);
    expect(
      JSON.stringify(toApiError(new BadRequestException('Unexpected token < in JSON'), 'r').body),
    ).not.toContain('Unexpected token');
  });

  it('never leaks an internal error message', () => {
    const { status, body } = toApiError(new Error('relation "secret_table" does not exist'), 'r3');
    expect(status).toBe(500);
    expect(body).toMatchObject({ code: 'internal_error', retryable: true, requestId: 'r3' });
    expect(JSON.stringify(body)).not.toContain('secret_table');
  });
});
