import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AchieveMilestoneHandler } from './application/use-cases/commands/achieve-milestone/achieve-milestone.handler';
import { CancelMilestoneHandler } from './application/use-cases/commands/cancel-milestone/cancel-milestone.handler';
import { ReviseMilestoneHandler } from './application/use-cases/commands/revise-milestone/revise-milestone.handler';
import { SetMilestoneHandler } from './application/use-cases/commands/set-milestone/set-milestone.handler';
import { GetMilestoneHandler } from './application/use-cases/queries/get-milestone/get-milestone.handler';
import { ListMilestonesHandler } from './application/use-cases/queries/list-milestones/list-milestones.handler';
import { ListTransactionMilestonesHandler } from './application/use-cases/queries/list-transaction-milestones/list-transaction-milestones.handler';
import { MILESTONE_REPOSITORY } from './domain/repositories';
import { PrismaMilestoneRepository } from './infrastructure/persistence/prisma-milestone.repository';
import { MilestonesController } from './presentation/http/controllers/milestones.controller';

/** Milestones agreed on a transaction (ADR-030), one handler per use case (ADR-029). */
@Module({
  imports: [OrganizationsModule, AuditTrailModule],
  controllers: [MilestonesController],
  providers: [
    SetMilestoneHandler,
    ReviseMilestoneHandler,
    AchieveMilestoneHandler,
    CancelMilestoneHandler,
    ListTransactionMilestonesHandler,
    ListMilestonesHandler,
    GetMilestoneHandler,
    { provide: MILESTONE_REPOSITORY, useClass: PrismaMilestoneRepository },
  ],
})
export class MilestonesModule {}
