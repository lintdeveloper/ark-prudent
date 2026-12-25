import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { GetTransactionActivityHandler } from './application/use-cases/queries/get-transaction-activity/get-transaction-activity.handler';
import { ListAuditEntriesHandler } from './application/use-cases/queries/list-audit-entries/list-audit-entries.handler';
import { VerifyAuditTrailHandler } from './application/use-cases/queries/verify-audit-trail/verify-audit-trail.handler';
import { ActivityController } from './presentation/http/controllers/activity.controller';

/** A transaction's activity history and Prudent's view of the audit trail (ADR-032). Read-only. */
@Module({
  imports: [OrganizationsModule],
  controllers: [ActivityController],
  providers: [GetTransactionActivityHandler, ListAuditEntriesHandler, VerifyAuditTrailHandler],
})
export class ActivityModule {}
