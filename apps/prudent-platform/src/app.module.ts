import { randomUUID } from 'node:crypto';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { CORRELATION_ID_HEADER } from '@ark-prudent/contracts';
import { traceLogFields } from '@ark-prudent/telemetry';
import { LoggerModule } from 'nestjs-pino';
import type { PlatformConfig } from './config/config';
import { ConfigModule } from './config/config.module';
import { HealthController, RootController } from './health/health.controller';
import { DatabaseModule } from './infrastructure/database.module';
import { ApiErrorFilter } from './infrastructure/api-error.filter';
import { ResponseEnvelopeInterceptor } from './infrastructure/response-envelope';
import { AuthorizationModule } from './modules/authorization/authorization.module';
import { ActivityModule } from './modules/activity/activity.module';
import { AuditTrailModule } from './modules/audit/audit-trail.module';
import { IdentityModule } from './modules/identity/identity.module';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { MarketModule } from './modules/market/market.module';
import { MilestonesModule } from './modules/milestones/milestones.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { TransactionsModule } from './modules/transactions/transactions.module';
import { RequestBodyInterceptor } from './infrastructure/request-body';

/** A client-supplied correlation id is accepted only if it is short and printable; otherwise we mint one. */
const SAFE_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

@Module({})
export class AppModule {
  static forRoot(config: PlatformConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggerModule.forRoot({
          pinoHttp: {
            level: config.LOG_LEVEL,
            base: { service: 'prudent-platform', env: config.APP_ENV },
            genReqId: (req, res) => {
              const incoming = req.headers[CORRELATION_ID_HEADER];
              const id =
                typeof incoming === 'string' && SAFE_CORRELATION_ID.test(incoming) ? incoming : randomUUID();
              res.setHeader(CORRELATION_ID_HEADER, id);
              return id;
            },
            customProps: (req) => ({ correlationId: req.id }),
            // The active trace and span ids on every line, so a log line and its trace join
            // (ARK-41). Nothing is added while telemetry is off.
            mixin: traceLogFields,
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.headers["x-portal-key"]',
                'res.headers["set-cookie"]',
              ],
              censor: '[redacted]',
            },
            autoLogging: { ignore: (req) => req.url === '/health/live' },
          },
        }),
        DatabaseModule,
        // Order matters for the global guards: authentication runs before authorization.
        IdentityModule,
        AuthorizationModule,
        TenancyModule,
        AuditTrailModule,
        OrganizationsModule,
        TransactionsModule,
        MonitoringModule,
        MarketModule,
        MilestonesModule,
        ActivityModule,
        InvitationsModule,
        NotificationsModule,
      ],
      controllers: [RootController, HealthController],
      providers: [
        { provide: APP_FILTER, useClass: ApiErrorFilter },
        // First: every later interceptor and pipe sees the parsed body.
        { provide: APP_INTERCEPTOR, useClass: RequestBodyInterceptor },
        { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
      ],
    };
  }
}
