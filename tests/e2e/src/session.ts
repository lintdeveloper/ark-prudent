import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '@ark-prudent/auth';
import { ApiErrorSchema, PageMetaSchema } from '@ark-prudent/contracts';
import { z } from 'zod';
import { type DatabaseClient, type SampleUserKey, sampleUserEmail } from '@ark-prudent/database';

/**
 * Real sign-in for the e2e suites: every sample account in a test tenant gets the same random
 * password for this run, and tests sign in over HTTP exactly as a portal does. There is no other
 * way to get a session.
 */
export const RUN_PASSWORD = `e2e-${randomBytes(12).toString('base64url')}`;
let hash: Promise<string> | undefined;
export const runPasswordHash = () => (hash ??= hashPassword(RUN_PASSWORD));

export type Json = Record<string, unknown> & { status?: unknown; code?: string; data?: unknown };
export type FieldIssue = { field: string; code: string; message: string };
/** Loosely typed on purpose: tests parse what they rely on with the contract schemas. */
export type Body = {
  code?: string;
  message?: string;
  status?: unknown;
  fields?: FieldIssue[];
  meta?: Record<string, unknown>;
  [key: string]: unknown;
};
export type Item = { id: string; [key: string]: unknown };
export type Reply = {
  status: number;
  /** The envelope's `data` on success; the whole error body on failure (so `body.code` reads). */
  body: Body;
  /** `data` when it is a list (else empty). */
  items: Item[];
  envelope: Json;
  headers: Headers;
};
/** `[field, code]` pairs of a validation error, for compact assertions. */
export const fieldCodes = (r: Reply) => (r.body.fields ?? []).map((f) => [f.field, f.code]);

/** ADR-024: every success is `{ status: true, message, data, meta? }` and nothing else. */
const SuccessEnvelopeSchema = z
  .object({
    status: z.literal(true),
    message: z.string().min(1),
    data: z.unknown(),
    meta: PageMetaSchema.optional(),
  })
  .strict();

/**
 * Every response this client sees is checked against the envelope, so a single endpoint that drifts
 * from it fails whichever test happened to call it.
 */
function assertEnvelope(status: number, body: unknown, path: string): void {
  const ok = status < 400 ? SuccessEnvelopeSchema.safeParse(body) : ApiErrorSchema.strict().safeParse(body);
  if (!ok.success)
    throw new Error(`${path} answered ${status} outside the envelope: ${JSON.stringify(body)}`);
  if (status < 400 && !('data' in (body as object))) throw new Error(`${path} answered without data`);
}

export function apiClient(api: string) {
  const tokens = new Map<string, string>();

  async function send(path: string, init: RequestInit = {}, bearer?: string): Promise<Reply> {
    const res = await fetch(`${api}${path}`, {
      ...init,
      headers: {
        // A multipart body sets its own content type, boundary included.
        ...(init.body instanceof FormData ? {} : { 'content-type': 'application/json' }),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    const envelope = (await res.json()) as Json;
    assertEnvelope(res.status, envelope, path);
    const data = envelope.status === true ? envelope.data : envelope;
    return {
      status: res.status,
      body: (Array.isArray(data) ? { list: data } : data) as Body,
      items: Array.isArray(data) ? (data as Item[]) : [],
      envelope,
      headers: res.headers,
    };
  }

  async function signIn(email: string, password = RUN_PASSWORD): Promise<string> {
    if (!tokens.has(email)) {
      const res = await send('/v1/auth/sign-in', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.status !== 200)
        throw new Error(`sign-in for ${email} failed: ${res.status} ${JSON.stringify(res.envelope)}`);
      tokens.set(email, (res.body as { token: string }).token);
    }
    return tokens.get(email)!;
  }

  return {
    send,
    signIn,
    /** Call as a seeded sample user of `tenantId`. */
    async as(tenantId: string, key: SampleUserKey, path: string, init: RequestInit = {}) {
      return send(path, init, await signIn(sampleUserEmail(tenantId, key)));
    },
    /** Fetch as a sample user WITHOUT the envelope check: for downloads, which are not JSON. */
    async raw(tenantId: string, key: SampleUserKey, path: string): Promise<Response> {
      const bearer = await signIn(sampleUserEmail(tenantId, key));
      return fetch(`${api}${path}`, { headers: { authorization: `Bearer ${bearer}` } });
    },
    /** Call as any email that has a login. */
    async asEmail(email: string, path: string, init: RequestInit = {}, password?: string) {
      return send(path, init, await signIn(email, password));
    },
    forget: (email: string) => tokens.delete(email),
  };
}

/** A login with no `users` row (or with one, if `user` is given), for the membership edge cases. */
export async function createLogin(
  owner: DatabaseClient,
  tenantId: string,
  email: string,
  user?: { id: string; displayName: string },
): Promise<string> {
  const authUserId = randomUUID();
  await owner.$executeRaw`INSERT INTO auth_user (id, tenant_id, name, email, email_verified)
    VALUES (${authUserId}::uuid, ${tenantId}::uuid, ${user?.displayName ?? 'Test'}, ${email}, true)`;
  await owner.$executeRaw`INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
    VALUES (${randomUUID()}::uuid, ${authUserId}::uuid, ${authUserId}, 'credential', ${await runPasswordHash()})`;
  if (user)
    await owner.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name, email)
      VALUES (${user.id}::uuid, ${tenantId}::uuid, ${authUserId}, ${user.displayName}, ${email})`;
  return authUserId;
}
