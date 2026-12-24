export const EVIDENCE_STORAGE = Symbol('EVIDENCE_STORAGE');

/**
 * Where evidence bytes live. Content-addressed: a file is stored and fetched by its SHA-256, so the
 * database row and the bytes can always be checked against each other, and an identical upload is
 * stored once. Local disk now (ADR-026); an object-storage adapter later is a new class, not a change
 * to callers.
 */
export interface EvidenceStorage {
  /** Stores the bytes and returns their SHA-256 (lowercase hex). Safe to call twice with one file. */
  put(tenantId: string, bytes: Buffer): Promise<string>;
  /** The bytes for `sha256`. Throws if they are missing or no longer match their hash. */
  get(tenantId: string, sha256: string): Promise<Buffer>;
}
