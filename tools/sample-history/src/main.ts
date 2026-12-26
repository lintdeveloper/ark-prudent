import { config } from 'dotenv';
import { writeSampleHistory } from './history';

// `pnpm db:story`: write the sample book's monitoring history through the running API, after
// `pnpm db:seed`. Development and test only, like the seed it continues; a second run changes nothing.
config({ path: ['.env', '../../.env'], quiet: true });

async function main(): Promise<void> {
  const env = process.env.APP_ENV ?? 'development';
  if (!['development', 'test'].includes(env))
    throw new Error(`refusing to write sample history with APP_ENV=${env}`);
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error('SEED_PASSWORD is not set: the sample accounts cannot sign in without it');
  const apiUrl = process.env.PRUDENT_API_URL ?? 'http://localhost:3100';
  const result = await writeSampleHistory({
    apiUrl,
    password,
    emailDomain: process.env.SEED_EMAIL_DOMAIN ?? 'demo.arkprudent.app',
    log: (line) => console.log(line),
  });
  const total = Object.values(result.writes).reduce((a, b) => a + b, 0);
  console.log(`sample history: ${total === 0 ? 'already complete' : `${total} writes`} (${apiUrl})`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
