import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuthenticationError, createAccessTokenVerifier } from './verify';

const ISSUER = 'https://id.test.ark-prudent.local';
const TENANT = '0193f1a2-0000-7000-8000-000000000001';
let sign: (claims: Record<string, unknown>, aud?: string, exp?: string) => Promise<string>;
let verify: ReturnType<typeof createAccessTokenVerifier>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'EdDSA' };
  verify = createAccessTokenVerifier({
    issuer: ISSUER,
    audience: 'investor-portal',
    keys: { jwks: { keys: [jwk] } },
  });
  sign = (claims, aud = 'investor-portal', exp = '5m') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(privateKey);
});

describe('createAccessTokenVerifier', () => {
  it('resolves a branded actor whose tenant comes from the token', async () => {
    const actor = await verify(
      await sign({ sub: 'user-ada', tenant_id: TENANT, actor_kind: 'user', roles: ['investor'] }),
    );
    expect(actor).toMatchObject({
      kind: 'user',
      externalId: 'user-ada',
      tenantId: TENANT,
      roles: ['investor'],
    });
    expect(Object.isFrozen(actor)).toBe(true);
  });

  it('refuses an actor kind outside the vocabulary (only user and service exist)', async () => {
    const token = await sign({ sub: 'u', tenant_id: TENANT, actor_kind: 'agent' });
    await expect(verify(token)).rejects.toMatchObject({ reason: 'invalid_claims' });
  });

  it('refuses a token minted for another portal', async () => {
    const token = await sign({ sub: 'u', tenant_id: TENANT, actor_kind: 'user' }, 'investee-portal');
    await expect(verify(token)).rejects.toMatchObject({ reason: 'invalid_token' });
  });

  it('refuses an expired token with a distinct reason', async () => {
    const token = await sign({ sub: 'u', tenant_id: TENANT, actor_kind: 'user' }, 'investor-portal', '-1m');
    await expect(verify(token)).rejects.toMatchObject({ reason: 'expired' });
  });

  it('refuses a token with no tenant rather than defaulting one', async () => {
    const token = await sign({ sub: 'u', actor_kind: 'user' });
    await expect(verify(token)).rejects.toBeInstanceOf(AuthenticationError);
    await expect(verify(token)).rejects.toMatchObject({ reason: 'invalid_claims' });
  });

  it('refuses an unsigned token', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: 'u', tenant_id: TENANT, actor_kind: 'user' })).toString(
      'base64url',
    );
    await expect(verify(`${header}.${body}.`)).rejects.toMatchObject({ reason: 'invalid_token' });
  });
});
