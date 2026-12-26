import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { writeSampleHistory } from './history';
import { historyPasswords } from './passwords';

// `pnpm db:story`: write the sample book's monitoring history through the running API, after
// `pnpm db:seed`; a second run changes nothing. Development and test sign in with SEED_PASSWORD. A
// deployed demo tenant: `pnpm db:story -- --deployed-demo --credentials <file>`, after
// `db:seed -- --deployed-demo` and `demo:credentials`, signing each account in with its own password.
config({ path: ['.env', '../../.env'], quiet: true });

async function main(): Promise<void> {
  const at = process.argv.indexOf('--credentials');
  const file = at === -1 ? undefined : process.argv[at + 1];
  const password = historyPasswords({
    env: process.env.APP_ENV ?? 'development',
    deployedDemo: process.argv.includes('--deployed-demo'),
    seedPassword: process.env.SEED_PASSWORD,
    credentials:
      file === undefined
        ? undefined
        : readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), 'utf8'),
  });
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
