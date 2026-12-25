import { CloseTransactionHandler } from './application/use-cases/commands/close-transaction/close-transaction.handler';
import { AmendTransactionHandler } from './application/use-cases/commands/amend-transaction/amend-transaction.handler';
import { ListAmendmentsHandler } from './application/use-cases/queries/list-amendments/list-amendments.handler';
import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ExposureController } from './presentation/http/controllers/exposure.controller';
import { TransactionsController } from './presentation/http/controllers/transactions.controller';
import { OpenTransactionHandler } from './application/use-cases/commands/open-transaction/open-transaction.handler';
import { RecordRepaymentHandler } from './application/use-cases/commands/record-repayment/record-repayment.handler';
import { ReverseRepaymentHandler } from './application/use-cases/commands/reverse-repayment/reverse-repayment.handler';
import { ListTransactionsHandler } from './application/use-cases/queries/list-transactions/list-transactions.handler';
import { GetTransactionHandler } from './application/use-cases/queries/get-transaction/get-transaction.handler';
import { ListAccessGrantsHandler } from './application/use-cases/queries/list-access-grants/list-access-grants.handler';
import { ListRepaymentsHandler } from './application/use-cases/queries/list-repayments/list-repayments.handler';
import { GetPortfolioExposureHandler } from './application/use-cases/queries/get-portfolio-exposure/get-portfolio-exposure.handler';
import { GetBookExposureHandler } from './application/use-cases/queries/get-book-exposure/get-book-exposure.handler';
import { TRANSACTION_REPOSITORY } from './domain/repositories';
import { PrismaTransactionRepository } from './infrastructure/persistence/prisma-transaction.repository';

/** Transactions, repayments and exposure, one handler per use case (ADR-029). */
@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [TransactionsController, ExposureController],
  providers: [
    AmendTransactionHandler,
    CloseTransactionHandler,
    ListAmendmentsHandler,
    OpenTransactionHandler,
    RecordRepaymentHandler,
    ReverseRepaymentHandler,
    ListTransactionsHandler,
    GetTransactionHandler,
    ListAccessGrantsHandler,
    ListRepaymentsHandler,
    GetPortfolioExposureHandler,
    GetBookExposureHandler,
    { provide: TRANSACTION_REPOSITORY, useClass: PrismaTransactionRepository },
  ],
})
export class TransactionsModule {}
