import { existsSync } from 'node:fs';
import { config } from 'dotenv';
import { REPO_ROOT } from './processes';

config({ path: `${REPO_ROOT}/.env`, quiet: true });

for (const key of ['DATABASE_URL', 'AUTH_DATABASE_URL', 'WORKER_DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  if (!process.env[key])
    throw new Error(`${key} is not set: run \`cp .env.example .env && pnpm infra:up && pnpm db:migrate\``);
}
// e2e runs the BUILT artefacts (what deploys), so a missing build is a setup error, not a skip.
for (const artefact of ['apps/prudent-platform/dist/main.js', 'apps/prudent-worker/dist/main.js']) {
  if (!existsSync(`${REPO_ROOT}/${artefact}`))
    throw new Error(`${artefact} missing: run \`pnpm build\` first`);
}
