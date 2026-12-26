import { randomInt } from 'node:crypto';
import type { DatabaseClient } from './client';
import { organizationScope, withOrganizationTx } from './organization-scope';
import {
  SAMPLE_ORGANIZATIONS,
  SAMPLE_USERS,
  sampleAuthUserId,
  sampleId,
  sampleOrgId,
  sampleUserId,
} from './sample-data';
import { tenantScope } from './tenant-scope';

/**
 * Demo credentials for a deployed tenant (ARK-32): every sample account gets its own strong
 * password, generated here and never stored in plain text. The seed's single SEED_PASSWORD is for
 * development; a reviewer's accounts must not share one.
 */

/** No look-alikes (0/O, 1/l/I), so a password copied by eye from the form still works. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Four groups of six from a 55-character alphabet: about 138 bits, and readable. */
export function demoPassword(pick: (max: number) => number = randomInt): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let group = '';
    for (let i = 0; i < 6; i++) group += ALPHABET[pick(ALPHABET.length)];
    groups.push(group);
  }
  return groups.join('-');
}

export type PortalKind = 'admin' | 'investor' | 'investee';
export type DemoCredential = {
  key: string;
  name: string;
  email: string;
  role: string;
  portal: PortalKind;
  password: string;
};

const PORTAL_OF: Record<string, PortalKind> = {
  prudent: 'admin',
  investor: 'investor',
  investee: 'investee',
};

/**
 * Give each sample account in `tenantId` a new unique password and end its sessions, in one
 * transaction: either every account changes or none does. Refuses a tenant whose sample accounts
 * are not all there, rather than create accounts on a deployed database.
 */
export async function rotateDemoPasswords(
  owner: DatabaseClient,
  tenantId: string,
  hash: (password: string) => Promise<string>,
  options: {
    keys?: readonly string[];
    /** Runs inside the transaction, before commit: if it throws, no password changes. */
    beforeCommit?: (creds: DemoCredential[]) => Promise<void>;
  } = {},
): Promise<DemoCredential[]> {
  const keys = options.keys ?? SAMPLE_USERS.map((u) => u.key);
  const users = keys.map((key) => {
    const u = SAMPLE_USERS.find((s) => s.key === key);
    if (!u) throw new Error(`unknown sample account "${key}"`);
    return u;
  });
  const passwords = users.map(() => demoPassword());
  if (new Set(passwords).size !== passwords.length)
    throw new Error('generated passwords collided; run it again');
  const hashes = await Promise.all(passwords.map(hash));

  // Acting as the tenant's Prudent organization: the session-ending function refuses any other
  // scope, as it does for the API (ADR-036).
  const prudent = organizationScope(tenantScope(tenantId), sampleOrgId(tenantId, 'prudent'));
  return withOrganizationTx(owner, prudent, async (tx) => {
    const out: DemoCredential[] = [];
    for (const [i, u] of users.entries()) {
      const authUserId = sampleAuthUserId(tenantId, u.key);
      const [found] = await tx.$queryRaw<{ email: string }[]>`
        SELECT email FROM auth_user WHERE id = ${authUserId}::uuid AND tenant_id = ${tenantId}::uuid`;
      if (!found) throw new Error(`tenant ${tenantId} has no "${u.key}" account: seed the sample book first`);
      // Keyed on the login, not the row id: a credential the reset flow created has another id.
      await tx.$executeRaw`
        INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
        VALUES (${sampleId(tenantId, `auth-account:${u.key}`)}::uuid, ${authUserId}::uuid, ${authUserId}, 'credential',
                ${hashes[i]!})
        ON CONFLICT (provider_id, account_id) DO UPDATE SET password = EXCLUDED.password, updated_at = now()`;
      // The old password may be known to someone; a session it opened must not outlive it.
      await tx.$queryRaw`SELECT prudent_revoke_user_sessions(${sampleUserId(tenantId, u.key)}::uuid)`;
      const type = SAMPLE_ORGANIZATIONS.find((o) => o.key === u.org)!.type;
      out.push({
        key: u.key,
        name: u.name,
        email: found.email,
        role: u.role,
        portal: PORTAL_OF[type]!,
        password: passwords[i]!,
      });
    }
    await options.beforeCommit?.(out);
    return out;
  });
}

/** The credentials file: one block per account, for the person filling in the submission form. */
export function formatDemoCredentials(
  creds: readonly DemoCredential[],
  urls: Partial<Record<PortalKind, string>> = {},
): string {
  const lines = [
    '# Demo credentials. Never commit this file or paste it anywhere but the submission form.',
    '# Each account signs in only on its own portal.',
    '',
  ];
  for (const c of creds) {
    lines.push(
      `[${c.key}]`,
      `name     = ${c.name}`,
      `role     = ${c.role}`,
      `portal   = ${c.portal}${urls[c.portal] ? ` ${urls[c.portal]}` : ''}`,
      `email    = ${c.email}`,
      `password = ${c.password}`,
      '',
    );
  }
  return lines.join('\n');
}

/**
 * Reads a file `formatDemoCredentials` wrote back into a password per account key, so the sample
 * history can sign each demo account in on a deployed database, where no shared password exists.
 * Refuses a file with no accounts, or an account block without a password, rather than returning
 * a partial map that fails later on a sign-in nobody can explain.
 */
export function parseDemoCredentials(text: string): Map<string, string> {
  const passwords = new Map<string, string>();
  let key: string | undefined;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const block = /^\[([a-z0-9-]+)\]$/.exec(line);
    if (block) {
      if (key !== undefined) throw new Error(`demo credentials: [${key}] has no password`);
      key = block[1];
      continue;
    }
    const field = /^password\s*=\s*(\S+)$/.exec(line);
    if (field && key !== undefined) {
      passwords.set(key, field[1]!);
      key = undefined;
    }
  }
  if (key !== undefined) throw new Error(`demo credentials: [${key}] has no password`);
  if (passwords.size === 0) throw new Error('demo credentials: the file lists no accounts');
  return passwords;
}

/**
 * Whether `pnpm db:seed` may run (ARK-32). Development and test seed freely. Anything else is a
 * deployed database, seeded only for a demo tenant on purpose (`--deployed-demo`) and never with
 * the shared SEED_PASSWORD: its accounts are created unable to sign in until
 * `pnpm demo:credentials` gives each its own password.
 */
export function seedRefusal(
  env: string,
  opts: { deployedDemo: boolean; password: boolean },
): string | undefined {
  if (env === 'development' || env === 'test') return undefined;
  if (!opts.deployedDemo)
    return `refusing to seed sample data with APP_ENV=${env}; pass --deployed-demo to seed a demo tenant on a deployed database`;
  if (opts.password)
    return 'a deployed demo tenant is seeded without SEED_PASSWORD; unset it, then run `pnpm demo:credentials` for per-account passwords';
  return undefined;
}
