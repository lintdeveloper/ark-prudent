import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * The session cookie's contents: the API's signed session token and when it expires. Sealed with
 * AES-256-GCM under the portal's own key, so the browser can neither read the token nor alter it
 * undetected (ADR-018 §1). Each portal has its own key, so a cookie from one portal is noise to
 * another.
 */
export type SessionPayload = { token: string; expiresAt: string };

const VERSION = 'v1';

function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(`ark-prudent portal session ${VERSION}\0${secret}`).digest();
}

export function sealSession(payload: SessionPayload, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), body.toString('base64url'), tag.toString('base64url')].join('.');
}

/**
 * The payload, or undefined for anything that is not a cookie this portal sealed, has been altered,
 * or has expired. Never throws: a bad cookie is the same as no cookie.
 */
export function unsealSession(
  sealed: string | undefined,
  secret: string,
  now = new Date(),
): SessionPayload | undefined {
  if (!sealed) return undefined;
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return undefined;
  try {
    const [, iv, body, tag] = parts as [string, string, string, string];
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const json = Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString(
      'utf8',
    );
    const value: unknown = JSON.parse(json);
    if (
      typeof value !== 'object' ||
      value === null ||
      typeof (value as SessionPayload).token !== 'string' ||
      typeof (value as SessionPayload).expiresAt !== 'string'
    )
      return undefined;
    const payload = value as SessionPayload;
    const expires = Date.parse(payload.expiresAt);
    if (!Number.isFinite(expires) || expires <= now.getTime()) return undefined;
    return { token: payload.token, expiresAt: payload.expiresAt };
  } catch {
    return undefined;
  }
}
