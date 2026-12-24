import { describe, expect, it } from 'vitest';
import { DEV_TOKEN_ISSUER, createDevTokenIssuer } from './dev-issuer';
import { AuthenticationError, createAccessTokenVerifier } from './verify';

const TENANT = '0193f1a2-0000-7000-8000-0000000000d1';
const request = {
  tenantId: TENANT,
  subject: 'dev-ada',
  actorKind: 'agent' as const,
  roles: ['approver' as const],
  actingAgent: 'agt-payouts',
  audience: 'prudent-platform',
  expiresInSeconds: 300,
};

describe('createDevTokenIssuer', () => {
  it('issues tokens the production verifier accepts, with the claims it was asked for', async () => {
    const issuer = await createDevTokenIssuer();
    const verify = createAccessTokenVerifier({
      issuer: DEV_TOKEN_ISSUER,
      audience: 'prudent-platform',
      keys: { jwks: issuer.jwks },
    });
    expect(await verify(await issuer.issue(request))).toMatchObject({
      kind: 'agent',
      subject: 'dev-ada',
      tenantId: TENANT,
      roles: ['approver'],
      actingAgent: 'agt-payouts',
    });
  });

  it('publishes only the public key', async () => {
    const { jwks } = await createDevTokenIssuer();
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).not.toHaveProperty('d');
  });

  it('does not trust tokens from another issuer instance (keys are per process)', async () => {
    const a = await createDevTokenIssuer();
    const b = await createDevTokenIssuer();
    const verifyB = createAccessTokenVerifier({
      issuer: DEV_TOKEN_ISSUER,
      audience: 'prudent-platform',
      keys: { jwks: b.jwks },
    });
    await expect(verifyB(await a.issue(request))).rejects.toBeInstanceOf(AuthenticationError);
  });
});
