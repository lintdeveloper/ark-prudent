import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ExportAuditTrailHandler } from './application/use-cases/commands/export-audit-trail/export-audit-trail.handler';
import { GetTransactionActivityHandler } from './application/use-cases/queries/get-transaction-activity/get-transaction-activity.handler';
import { ListAuditEntriesHandler } from './application/use-cases/queries/list-audit-entries/list-audit-entries.handler';
import { VerifyAuditTrailHandler } from './application/use-cases/queries/verify-audit-trail/verify-audit-trail.handler';
import { ActivityController } from './presentation/http/controllers/activity.controller';

/**
 * A transaction's activity history and Prudent's view of the audit trail (ADR-032). Read-only, but
 * for the auditor export, which records itself in the trail (ADR-042).
 */
@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [ActivityController],
  providers: [
    GetTransactionActivityHandler,
    ListAuditEntriesHandler,
    VerifyAuditTrailHandler,
    ExportAuditTrailHandler,
  ],
})
export class ActivityModule {}
