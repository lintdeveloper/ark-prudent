import 'server-only';
import type { OrganizationType } from '@ark-prudent/contracts';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OrganizationView, Viewer } from '../types.js';
import type { Store } from './model.js';
import { seed } from './seed.js';

/**
 * The book lives in ONE file that all three portals share, so a report the administrator publishes
 * is on the investor's screen at the next page load (each portal is its own server process, and an
 * in-memory copy each would never meet). Reloaded when the file changes; written after every
 * successful action. Delete the file — or set PORTAL_DEMO_BOOK elsewhere — to start over.
 */
export function demoBookPath(): string {
  return process.env.PORTAL_DEMO_BOOK ?? join(tmpdir(), 'ark-prudent-demo-book.json');
}

export let cached: { mtimeMs: number; store: Store } | undefined;

export function store(): Store {
  const path = demoBookPath();
  try {
    const { mtimeMs } = statSync(path);
    if (!cached || cached.mtimeMs !== mtimeMs)
      cached = { mtimeMs, store: JSON.parse(readFileSync(path, 'utf8')) as Store };
    return cached.store;
  } catch {
    const fresh = seed();
    save(fresh);
    return fresh;
  }
}

export function save(s: Store) {
  const path = demoBookPath();
  // Write then rename, so a portal reading at the same moment never sees half a file.
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, path);
  cached = { mtimeMs: statSync(path).mtimeMs, store: s };
}

/** The sample people a reviewer can sign in as, per organisation type. */
export function demoPersonas(
  type: OrganizationType,
): { key: string; name: string; email: string; organization: string; role: string }[] {
  const s = store();
  return s.people
    .filter(
      (p) =>
        p.status === 'active' &&
        s.orgs.find((o) => o.id === p.organizationId)?.type === type &&
        p.email.endsWith('@demo.arkprudent.app'),
    )
    .map((p) => ({
      key: p.key,
      name: p.name,
      email: p.email,
      organization: s.orgs.find((o) => o.id === p.organizationId)!.name,
      role: p.role,
    }));
}

export function demoViewer(key: string): Viewer | undefined {
  const s = store();
  const p = s.people.find((x) => x.key === key && x.status === 'active');
  const org = p && s.orgs.find((o) => o.id === p.organizationId);
  if (!p || !org) return undefined;
  return { userId: p.id, name: p.name, organizationId: org.id, type: org.type, role: p.role };
}

export function demoOrganization(id: string): OrganizationView | undefined {
  return store().orgs.find((o) => o.id === id);
}

// ── derived views ────────────────────────────────────────────────────────────────────────────────
