import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Migrations run as the schema OWNER (MIGRATION_DATABASE_URL), never as the runtime roles: the API
// and worker connect as prudent_app / prudent_worker, which cannot run DDL and are subject to RLS.
// `prisma generate` needs no database, so a missing URL is tolerated here and refused by the CLI
// commands that actually connect.
config({ path: ['.env', '../../.env'], quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? '' },
});
