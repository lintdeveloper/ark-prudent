import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export type DatabaseClientOptions = {
  connectionString: string;
  /** Shown in pg_stat_activity, so an operator can tell the API's connections from the worker's. */
  applicationName: string;
  maxConnections?: number;
  /** Server-side cap so one runaway query cannot hold a pool connection indefinitely. */
  statementTimeoutMs?: number;
};

export function createDatabaseClient(options: DatabaseClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    application_name: options.applicationName,
    max: options.maxConnections ?? 10,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({ adapter });
}

export type DatabaseClient = PrismaClient;
