import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { assertConnectionSecurity, createDatabaseClient, type DatabaseClient } from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../config/config';

export const DATABASE = Symbol('DATABASE');

@Injectable()
class DatabaseLifecycle implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  /**
   * Deployed, refuse to start on a connection the server reports as plaintext (ADR-037). An
   * unreachable database is logged and left to readiness, which applies the same rule per probe.
   */
  async onModuleInit(): Promise<void> {
    const check = await assertConnectionSecurity(
      (sql) => this.db.$queryRawUnsafe(sql),
      this.config.APP_ENV,
      'DATABASE_URL',
    );
    if (check.outcome === 'unverified')
      new Logger('DatabaseModule').warn(
        { reason: check.reason },
        'DATABASE_URL: TLS not verified at boot (database unreachable); readiness will verify it',
      );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [PLATFORM_CONFIG],
      useFactory: (config: PlatformConfig): DatabaseClient =>
        createDatabaseClient({
          connectionString: config.DATABASE_URL,
          applicationName: 'prudent-platform',
          maxConnections: config.DB_POOL_MAX,
        }),
    },
    DatabaseLifecycle,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}
