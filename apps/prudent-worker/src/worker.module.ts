import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { assertConnectionSecurity, createDatabaseClient, type DatabaseClient } from '@ark-prudent/database';
import { traceLogFields } from '@ark-prudent/telemetry';
import { LoggerModule } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from './config';
import { DATABASE } from './database';
import { emailConsumers } from './email/email-consumers';
import { smtpMailer } from './email/smtp-mailer';
import { EVENT_CONSUMERS } from './outbox/event-handlers';
import { MarketDataService } from './market/market-data.service';
import { OutboxRelayService } from './outbox/outbox-relay.service';
import { RateLimitSweeper } from './maintenance/rate-limit-sweeper';
import { AuditSealer } from './maintenance/audit-sealer';

@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            level: config.LOG_LEVEL,
            base: { service: 'prudent-worker', env: config.APP_ENV },
            // The active trace and span ids, so a relay or job log line joins its trace (ARK-41).
            mixin: traceLogFields,
          },
        }),
      ],
      providers: [
        { provide: WORKER_CONFIG, useValue: config },
        {
          provide: DATABASE,
          // Deployed, refuse to start on a connection the server reports as plaintext (ADR-037). An
          // unreachable database is logged: the worker has no readiness probe, and every connection
          // it opens is still bound by sslmode=verify-full, which node-postgres will not downgrade.
          useFactory: async (): Promise<DatabaseClient> => {
            const db = createDatabaseClient({
              connectionString: config.DATABASE_URL,
              applicationName: 'prudent-worker',
              maxConnections: config.DB_POOL_MAX,
            });
            const check = await assertConnectionSecurity(
              (sql) => db.$queryRawUnsafe(sql),
              config.APP_ENV,
              'DATABASE_URL',
            );
            if (check.outcome === 'unverified')
              new Logger('WorkerModule').warn(
                { reason: check.reason },
                'DATABASE_URL: TLS not verified at boot (database unreachable)',
              );
            return db;
          },
        },
        { provide: EVENT_CONSUMERS, useValue: emailConsumers(smtpMailer(config.SMTP_URL, config.MAIL_FROM)) },
        OutboxRelayService,
        MarketDataService,
        RateLimitSweeper,
        AuditSealer,
      ],
    };
  }
}
