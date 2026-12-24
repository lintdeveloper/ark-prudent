import { config } from 'dotenv';
import { createDatabaseClient } from '../client';
import { seedSampleData } from '../sample-data';

// `pnpm db:seed`: load the assessment's sample book into the development tenant, as the schema
// owner. Development and test databases only; it refuses any other APP_ENV.
config({ path: ['.env', '../../.env'], quiet: true });

const DEV_TENANT_ID = '01940000-0000-7000-8000-00000000de01';

async function main(): Promise<void> {
  const env = process.env.APP_ENV ?? 'development';
  if (!['development', 'test'].includes(env))
    throw new Error(`refusing to seed sample data with APP_ENV=${env}`);
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set');
  const tenantId = process.env.SEED_TENANT_ID ?? DEV_TENANT_ID;
  const db = createDatabaseClient({ connectionString: url, applicationName: 'prudent-seed' });
  try {
    await seedSampleData(db, tenantId, 'Prudent Monitoring (development)');
    console.log(`seeded the sample book into tenant ${tenantId}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
