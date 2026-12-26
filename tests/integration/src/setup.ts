import { config } from 'dotenv';

config({ path: '../../.env', quiet: true });

// A missing database is a FAILED run, not a skipped one: a suite that silently skips reads as green.
for (const key of ['DATABASE_URL', 'AUTH_DATABASE_URL', 'WORKER_DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  if (!process.env[key])
    throw new Error(`${key} is not set: run \`cp .env.example .env && pnpm infra:up && pnpm db:migrate\``);
}
