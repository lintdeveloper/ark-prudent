import { createHash, randomBytes } from 'node:crypto';

/**
 * A single-use secret for a link (invitations). 32 random bytes, base64url: 256 bits, well above
 * OWASP's 128-bit floor. Only its SHA-256 is stored, so a database read gives nobody a working link.
 */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256, hex. A fast hash is right here: the input is already 256 random bits, not a password. */
export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
