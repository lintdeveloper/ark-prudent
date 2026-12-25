import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { EvidenceStorage } from '../../application/ports/evidence-storage.port';

const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Evidence on the server's disk: `<root>/<tenantId>/<aa>/<sha256>`. Writes go to a temporary file
 * and are renamed into place, so a file is either whole or absent. Reads re-hash the bytes, so a file
 * changed on disk is refused rather than served as evidence.
 *
 * Deployed, `root` must be a persistent volume, and there must be one API instance (ADR-026).
 */
export class LocalDiskEvidenceStorage implements EvidenceStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async put(tenantId: string, bytes: Buffer): Promise<string> {
    const sha256 = hashOf(bytes);
    const path = this.pathFor(tenantId, sha256);
    // Content-addressed: an intact copy is already here. A damaged one (truncated by a crash, or
    // altered) is replaced, so uploading the file again repairs it.
    if (await intact(path, sha256)) return sha256;
    await mkdir(join(path, '..'), { recursive: true });
    const temporary = `${path}.${randomUUID()}.partial`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync(); // on disk before it becomes visible under its final name
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
    return sha256;
  }

  async get(tenantId: string, sha256: string): Promise<Buffer> {
    const bytes = await readFile(this.pathFor(tenantId, sha256));
    const actual = hashOf(bytes);
    if (actual !== sha256)
      throw new Error(`evidence ${sha256} in tenant ${tenantId} no longer matches its hash`);
    return bytes;
  }

  private pathFor(tenantId: string, sha256: string): string {
    // Both parts are checked, so neither can walk out of the root.
    if (!UUID.test(tenantId)) throw new Error('not a tenant id');
    if (!SHA256.test(sha256)) throw new Error('not a sha256');
    return join(this.root, tenantId, sha256.slice(0, 2), sha256);
  }
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function intact(path: string, sha256: string): Promise<boolean> {
  try {
    return hashOf(await readFile(path)) === sha256;
  } catch {
    return false; // absent or unreadable: write it
  }
}
