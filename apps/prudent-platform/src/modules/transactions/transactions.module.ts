import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ExposureService } from './exposure.service';
import { RepaymentsService } from './repayments.service';
import {
  ExposureController,
  TransactionsController,
} from './presentation/http/controllers/transactions.controller';
import { TRANSACTION_REPOSITORY } from './domain/repositories';
import { PrismaTransactionRepository } from './infrastructure/persistence/prisma-transaction.repository';
import { TransactionsService } from './transactions.service';

@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [TransactionsController, ExposureController],
  providers: [
    TransactionsService,
    RepaymentsService,
    ExposureService,
    { provide: TRANSACTION_REPOSITORY, useClass: PrismaTransactionRepository },
  ],
})
export class TransactionsModule {}
