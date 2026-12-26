import 'server-only';
import type { OrganizationType } from '@ark-prudent/contracts';
import { closeSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OrganizationView, Viewer } from '../types.js';
import { BOOK_VERSION, type Store } from './model.js';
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

/**
 * The book, re-read when the file changed. `reread` skips the cache entirely: inside the lock an
 * action must see the last save even if two saves landed within the file system's mtime resolution.
 */
export function store(options: { reread?: boolean } = {}): Store {
  const path = demoBookPath();
  try {
    const { mtimeMs } = statSync(path);
    if (options.reread || !cached || cached.mtimeMs !== mtimeMs) {
      const read = JSON.parse(readFileSync(path, 'utf8')) as Partial<Store>;
      // A book saved in another shape starts over: it is sample data, and reading it as this shape
      // would fail on the first page that needs a field it lacks.
      if (read.version !== BOOK_VERSION) return reseed();
      cached = { mtimeMs, store: read as Store };
    }
    return cached.store;
  } catch {
    return reseed();
  }
}

function reseed(): Store {
  const fresh = seed();
  save(fresh);
  return fresh;
}

export function save(s: Store) {
  const path = demoBookPath();
  // Write then rename, so a portal reading at the same moment never sees half a file.
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, path);
  cached = { mtimeMs: statSync(path).mtimeMs, store: s };
}

/** How long a lock may be held before it is taken to be left by a crashed portal and broken. */
export const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5_000;

/**
 * Runs `fn` holding the book's lock: a file created exclusively (`wx`), so only one portal process
 * holds it at a time. A lock older than LOCK_STALE_MS is broken, so a portal killed mid-action does
 * not freeze the others; waiting longer than LOCK_WAIT_MS fails the action rather than hanging it.
 */
export async function withBookLock<T>(fn: () => Promise<T>): Promise<T> {
  const lock = `${demoBookPath()}.lock`;
  const giveUpAt = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
          rmSync(lock, { force: true });
          continue;
        }
      } catch {
        continue; // released between our attempt and the stat: try again at once
      }
      if (Date.now() > giveUpAt) throw new Error(`The sample book stayed locked: ${lock}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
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
