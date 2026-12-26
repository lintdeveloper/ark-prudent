import { SAMPLE_USERS, parseDemoCredentials } from '@ark-prudent/database';
import type { SampleUserKey } from './history';

export type PasswordSource = {
  /** APP_ENV of this process. */
  env: string;
  /** `--deployed-demo` was passed. */
  deployedDemo: boolean;
  /** SEED_PASSWORD, if set. */
  seedPassword?: string;
  /** The contents of the `--credentials` file, if one was named. */
  credentials?: string;
};

/**
 * Where the sample accounts' passwords come from. Development and test: the shared SEED_PASSWORD,
 * as before. Any other APP_ENV is a deployed database, written to only for a demo tenant on purpose
 * (`--deployed-demo`, the same flag `db:seed` requires there) and only with each account's own
 * password from the `demo:credentials` file: a deployed tenant has no shared password (ARK-32).
 */
export function historyPasswords(source: PasswordSource): string | ((person: SampleUserKey) => string) {
  if (['development', 'test'].includes(source.env)) {
    if (!source.seedPassword)
      throw new Error('SEED_PASSWORD is not set: the sample accounts cannot sign in without it');
    return source.seedPassword;
  }
  if (!source.deployedDemo)
    throw new Error(`refusing to write sample history with APP_ENV=${source.env} without --deployed-demo`);
  if (source.credentials === undefined)
    throw new Error('--deployed-demo needs --credentials <file>, the file `demo:credentials` wrote');
  const passwords = parseDemoCredentials(source.credentials);
  // Every account up front: a missing one found at its sign-in would stop the run part-way.
  const missing = SAMPLE_USERS.map((u) => u.key).filter((key) => !passwords.has(key));
  if (missing.length > 0) throw new Error(`the credentials file has no password for ${missing.join(', ')}`);
  return (person) => {
    const password = passwords.get(person);
    if (!password) throw new Error(`the credentials file has no password for ${person}`);
    return password;
  };
}
