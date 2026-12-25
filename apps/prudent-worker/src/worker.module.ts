import { type DynamicModule, Module } from '@nestjs/common';
import { createDatabaseClient } from '@ark-prudent/database';
import { LoggerModule } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from './config';
import { DATABASE } from './database';
import { emailConsumers } from './email/email-consumers';
import { smtpMailer } from './email/smtp-mailer';
import { EVENT_CONSUMERS } from './outbox/event-handlers';
import { MarketDataService } from './market/market-data.service';
import { OutboxRelayService } from './outbox/outbox-relay.service';

@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: { level: config.LOG_LEVEL, base: { service: 'prudent-worker', env: config.APP_ENV } },
        }),
      ],
      providers: [
        { provide: WORKER_CONFIG, useValue: config },
        {
          provide: DATABASE,
          useFactory: () =>
            createDatabaseClient({
              connectionString: config.DATABASE_URL,
              applicationName: 'prudent-worker',
              maxConnections: config.DB_POOL_MAX,
            }),
        },
        { provide: EVENT_CONSUMERS, useValue: emailConsumers(smtpMailer(config.SMTP_URL, config.MAIL_FROM)) },
        OutboxRelayService,
        MarketDataService,
      ],
    };
  }
}
