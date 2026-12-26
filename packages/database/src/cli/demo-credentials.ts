import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hashPassword } from '@ark-prudent/auth';
import { config } from 'dotenv';
import { createDatabaseClient } from '../client';
import { formatDemoCredentials, rotateDemoPasswords } from '../demo-credentials';

// `pnpm demo:credentials [-- --out <file>] [-- --force]`: give every demo account in the tenant
// its own strong password (ARK-32) and end its sessions. Unlike `db:seed` it runs on a deployed
// database: that is what it is for. It refuses a tenant without the sample accounts.
//
// The passwords are written once, to a file only you can read (mode 0600), and never printed.
// The file is git-ignored; it belongs in the submission form and nowhere else.
config({ path: ['.env', '../../.env'], quiet: true });

const DEV_TENANT_ID = '01940000-0000-7000-8000-00000000de01';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set');
  const tenantId = process.env.SEED_TENANT_ID ?? DEV_TENANT_ID;
  // pnpm runs this in packages/database; resolve a relative --out against where it was typed.
  const out = resolve(process.env.INIT_CWD ?? process.cwd(), arg('out') ?? 'demo-credentials.txt');
  const force = process.argv.includes('--force');

  // The file is written inside the rotation's transaction, before it commits: a write that fails
  // rolls the change back and the old passwords keep working. An existing file is not replaced
  // unless asked, since it may be the only copy of the current passwords.
  const temp = `${out}.${process.pid}.tmp`;
  const file = await open(temp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  const db = createDatabaseClient({ connectionString: url, applicationName: 'prudent-demo-credentials' });
  let committed = false;
  try {
    if (!force) {
      const exists = await open(out, 'r').then(
        (f) => (void f.close(), true),
        () => false,
      );
      if (exists)
        throw new Error(`${out} exists; pass --force to replace it (the passwords in it stop working)`);
    }
    const creds = await rotateDemoPasswords(db, tenantId, hashPassword, {
      beforeCommit: async (rotated) => {
        await file.writeFile(
          formatDemoCredentials(rotated, {
            admin: process.env.ADMIN_PORTAL_URL,
            investor: process.env.INVESTOR_PORTAL_URL,
            investee: process.env.INVESTEE_PORTAL_URL,
          }),
        );
        await file.sync();
      },
    });
    committed = true;
    await file.close();
    await rename(temp, out);
    console.log(
      `${creds.length} demo accounts in tenant ${tenantId} have new passwords; written to ${out} (mode 0600)`,
    );
  } catch (err) {
    await file.close().catch(() => undefined);
    // Once committed, the temp file is the only copy of the passwords now in force: keep it.
    if (committed) {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(
        `the passwords changed but ${out} could not be written (${why}); they are kept in ${temp}`,
        { cause: err },
      );
    }
    await unlink(temp).catch(() => undefined);
    throw err;
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
