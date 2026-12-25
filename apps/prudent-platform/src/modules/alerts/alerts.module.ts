import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AlertsController } from './presentation/http/controllers/alerts.controller';
import { AlertsService } from './alerts.service';
import { RECOMMENDATION_REPOSITORY, RISK_ALERT_REPOSITORY } from './domain/repositories';
import {
  PrismaRecommendationRepository,
  PrismaRiskAlertRepository,
} from './infrastructure/persistence/prisma-alert.repositories';

@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [AlertsController],
  providers: [
    AlertsService,
    { provide: RISK_ALERT_REPOSITORY, useClass: PrismaRiskAlertRepository },
    { provide: RECOMMENDATION_REPOSITORY, useClass: PrismaRecommendationRepository },
  ],
  exports: [AlertsService],
})
export class AlertsModule {}
