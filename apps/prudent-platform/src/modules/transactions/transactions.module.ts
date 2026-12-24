import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ExposureService } from './exposure.service';
import { RepaymentsService } from './repayments.service';
import { ExposureController, TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';

@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [TransactionsController, ExposureController],
  providers: [TransactionsService, RepaymentsService, ExposureService],
})
export class TransactionsModule {}
