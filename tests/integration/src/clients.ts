import { randomUUID } from 'node:crypto';
import { type DatabaseClient, createDatabaseClient } from '@ark-prudent/database';

export const app = (max = 5): DatabaseClient =>
  createDatabaseClient({
    connectionString: process.env.DATABASE_URL!,
    applicationName: 'it-app',
    maxConnections: max,
  });
export const worker = (): DatabaseClient =>
  createDatabaseClient({ connectionString: process.env.WORKER_DATABASE_URL!, applicationName: 'it-worker' });
/** prudent_auth: Better Auth's role, the only one with any privilege on the auth tables (ADR-036). */
export const authRole = (): DatabaseClient =>
  createDatabaseClient({ connectionString: process.env.AUTH_DATABASE_URL!, applicationName: 'it-auth' });
export const owner = (): DatabaseClient =>
  createDatabaseClient({
    connectionString: process.env.MIGRATION_DATABASE_URL!,
    applicationName: 'it-owner',
  });

/** Every test gets fresh tenants, so no cleanup is needed (and audit entries cannot be deleted anyway). */
export async function newTenant(ownerDb: DatabaseClient, name = 'it'): Promise<string> {
  const id = randomUUID();
  await ownerDb.$executeRaw`INSERT INTO tenants (id, name) VALUES (${id}::uuid, ${`${name}-${id.slice(0, 8)}`})`;
  return id;
}
