import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabaseClient, type DatabaseClient } from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../config/config';

export const DATABASE = Symbol('DATABASE');

@Injectable()
class DatabaseLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly db: DatabaseClient) {}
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
