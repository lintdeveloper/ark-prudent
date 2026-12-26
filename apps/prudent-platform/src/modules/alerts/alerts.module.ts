import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AcknowledgeAlertHandler } from './application/use-cases/commands/acknowledge-alert/acknowledge-alert.handler';
import { AlertEmailNotifier } from './application/alert-email-notifier';
import { AlertSweepService } from './application/alert-sweep.service';
import { EvaluateAlertRulesHandler } from './application/use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.handler';
import { RaiseAlertHandler } from './application/use-cases/commands/raise-alert/raise-alert.handler';
import { CompleteRecommendationHandler } from './application/use-cases/commands/complete-recommendation/complete-recommendation.handler';
import { EvaluatePublishedReportHandler } from './application/use-cases/commands/evaluate-published-report/evaluate-published-report.handler';
import { RecordRecommendationHandler } from './application/use-cases/commands/record-recommendation/record-recommendation.handler';
import { ResolveAlertHandler } from './application/use-cases/commands/resolve-alert/resolve-alert.handler';
import { RespondToRecommendationHandler } from './application/use-cases/commands/respond-to-recommendation/respond-to-recommendation.handler';
import { WithdrawRecommendationHandler } from './application/use-cases/commands/withdraw-recommendation/withdraw-recommendation.handler';
import { GetAlertHandler } from './application/use-cases/queries/get-alert/get-alert.handler';
import { ListAlertsHandler } from './application/use-cases/queries/list-alerts/list-alerts.handler';
import { ListRecommendationsHandler } from './application/use-cases/queries/list-recommendations/list-recommendations.handler';
import { ListBookRecommendationsHandler } from './application/use-cases/queries/list-book-recommendations/list-book-recommendations.handler';
import { ListTransactionAlertsHandler } from './application/use-cases/queries/list-transaction-alerts/list-transaction-alerts.handler';
import { RECOMMENDATION_REPOSITORY, RISK_ALERT_REPOSITORY } from './domain/repositories';
import {
  PrismaRecommendationRepository,
  PrismaRiskAlertRepository,
} from './infrastructure/persistence/prisma-alert.repositories';
import { AlertsController } from './presentation/http/controllers/alerts.controller';

/** Risk alerts and recommendations (ADR-027, ADR-032), one handler per use case (ADR-029). */
@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [AlertsController],
  providers: [
    EvaluatePublishedReportHandler,
    EvaluateAlertRulesHandler,
    RaiseAlertHandler,
    AlertSweepService,
    AlertEmailNotifier,
    AcknowledgeAlertHandler,
    ResolveAlertHandler,
    RecordRecommendationHandler,
    RespondToRecommendationHandler,
    CompleteRecommendationHandler,
    WithdrawRecommendationHandler,
    ListAlertsHandler,
    GetAlertHandler,
    ListTransactionAlertsHandler,
    ListRecommendationsHandler,
    ListBookRecommendationsHandler,
    { provide: RISK_ALERT_REPOSITORY, useClass: PrismaRiskAlertRepository },
    { provide: RECOMMENDATION_REPOSITORY, useClass: PrismaRecommendationRepository },
  ],
  // Monitoring's publish use case evaluates the rule inside its own transaction.
  exports: [EvaluatePublishedReportHandler],
})
export class AlertsModule {}
