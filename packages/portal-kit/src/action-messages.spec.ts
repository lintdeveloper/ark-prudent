import { ERROR_CODES } from '@ark-prudent/contracts';
import { describe, expect, it } from 'vitest';
import { ACTION_ERRORS, actionErrorMessage } from './action-messages.js';
import { FORM_ERROR_CODES } from './data/types.js';

describe('action error messages', () => {
  it('has words for every check the portal makes on a form', () => {
    for (const code of FORM_ERROR_CODES) expect(ACTION_ERRORS[code], code).toBeTruthy();
  });

  it('has words for EVERY API error code, its own or the catalogue’s, so none shows as an identifier', () => {
    for (const code of ERROR_CODES) expect(actionErrorMessage(code), code).toBeTruthy();
  });

  it('only names codes that exist: a form code or an API code', () => {
    const known = new Set<string>([...ERROR_CODES, ...FORM_ERROR_CODES]);
    for (const code of Object.keys(ACTION_ERRORS)) expect(known.has(code), code).toBe(true);
  });

  it('has nothing to say for a code nobody issues (a crafted ?error=)', () => expect(actionErrorMessage('<script>')).toBeUndefined());
});
