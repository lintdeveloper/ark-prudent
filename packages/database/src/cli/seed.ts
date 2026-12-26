import { hashPassword } from '@ark-prudent/auth';
import { config } from 'dotenv';
import { createDatabaseClient } from '../client';
import { seedRefusal } from '../demo-credentials';
import { seedSampleData } from '../sample-data';

// `pnpm db:seed`: load the assessment's sample book into the development tenant, as the schema
// owner. Development and test databases freely; a deployed one only for a demo tenant, with
// --deployed-demo and without SEED_PASSWORD (then `pnpm demo:credentials`, ARK-32).
//
// The eight demo accounts sign in as <mailbox>@SEED_EMAIL_DOMAIN (default demo.arkprudent.app) with
// the password in SEED_PASSWORD. The password is read from the environment and never committed;
// without it the accounts are created but cannot sign in.
config({ path: ['.env', '../../.env'], quiet: true });

const DEV_TENANT_ID = '01940000-0000-7000-8000-00000000de01';

async function main(): Promise<void> {
  const env = process.env.APP_ENV ?? 'development';
  const refused = seedRefusal(env, {
    deployedDemo: process.argv.includes('--deployed-demo'),
    password: Boolean(process.env.SEED_PASSWORD),
  });
  if (refused) throw new Error(refused);
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set');
  const tenantId = process.env.SEED_TENANT_ID ?? DEV_TENANT_ID;
  const db = createDatabaseClient({ connectionString: url, applicationName: 'prudent-seed' });
  try {
    const password = process.env.SEED_PASSWORD;
    if (password !== undefined && password.length < 12)
      throw new Error('SEED_PASSWORD must be at least 12 characters');
    const emailDomain = process.env.SEED_EMAIL_DOMAIN ?? 'demo.arkprudent.app';
    await seedSampleData(db, tenantId, 'Prudent Monitoring (development)', {
      emailDomain,
      ...(password ? { passwordHash: await hashPassword(password) } : {}),
    });
    console.log(
      `seeded the sample book into tenant ${tenantId}; accounts sign in as <mailbox>@${emailDomain}` +
        (password ? '' : ' (no SEED_PASSWORD set, so they cannot sign in yet)'),
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
