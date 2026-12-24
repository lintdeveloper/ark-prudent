import { hash, verify } from '@node-rs/argon2';

/** `Algorithm.Argon2id` from @node-rs/argon2: an ambient const enum, so its value is written out. */
const ARGON2ID = 2;

/**
 * Argon2id at OWASP's minimum recommended cost (Password Storage Cheat Sheet: m=19 MiB, t=2, p=1).
 * Replaces Better Auth's default scrypt (ADR-013 §6). The parameters are encoded in each hash, so
 * raising them later re-hashes nobody and still verifies old hashes.
 */
export const ARGON2ID_PARAMS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2ID_PARAMS);
}

/** A malformed stored hash is a failed verification, never an exception that becomes a 500. */
export async function verifyPassword(input: { hash: string; password: string }): Promise<boolean> {
  try {
    return await verify(input.hash, input.password);
  } catch {
    return false;
  }
}
