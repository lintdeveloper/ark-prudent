import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiskEvidenceStorage } from './local-disk-evidence-storage';

const TENANT = '0193f1a2-0000-7000-8000-000000000001';
let root: string;
let storage: LocalDiskEvidenceStorage;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'evidence-'));
  storage = new LocalDiskEvidenceStorage(root);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('LocalDiskEvidenceStorage', () => {
  it('stores by SHA-256 and returns the same bytes, once per identical file', async () => {
    const bytes = Buffer.from('%PDF-1.7 inspection report');
    const sha = await storage.put(TENANT, bytes);
    expect(sha).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(await storage.put(TENANT, bytes)).toBe(sha);
    expect((await storage.get(TENANT, sha)).equals(bytes)).toBe(true);
    expect(await readdir(join(root, TENANT, sha.slice(0, 2)))).toEqual([sha]); // no partial files left
  });

  it('refuses to serve a file whose bytes were changed on disk', async () => {
    const sha = await storage.put(TENANT, Buffer.from('original'));
    await writeFile(join(root, TENANT, sha.slice(0, 2), sha), 'tampered');
    await expect(storage.get(TENANT, sha)).rejects.toThrow(/no longer matches/);
  });

  it('repairs a damaged file when the same bytes are uploaded again', async () => {
    const bytes = Buffer.from('%PDF-1.7 the real receipt');
    const sha = await storage.put(TENANT, bytes);
    await writeFile(join(root, TENANT, sha.slice(0, 2), sha), ''); // e.g. truncated by a crash
    await expect(storage.get(TENANT, sha)).rejects.toThrow(/no longer matches/);
    expect(await storage.put(TENANT, bytes)).toBe(sha);
    expect((await storage.get(TENANT, sha)).equals(bytes)).toBe(true);
  });

  it('keeps tenants apart and never builds a path from anything but a tenant id and a hash', async () => {
    const sha = await storage.put(TENANT, Buffer.from('x'));
    await expect(storage.get('0193f1a2-0000-7000-8000-000000000002', sha)).rejects.toThrow();
    await expect(storage.get('../..', sha)).rejects.toThrow(/tenant/);
    await expect(storage.get(TENANT, '../../etc/passwd')).rejects.toThrow(/sha256/);
  });
});
