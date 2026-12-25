import { Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { readReports } from '../../../../infrastructure/persistence/report-read';
import { ListReportsQuery } from './list-reports.query';

/** Reports on a visible transaction. Outside Prudent: published and superseded only. */
@Injectable()
export class ListReportsHandler implements IUseCase<ListReportsQuery, ReportView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListReportsQuery): Promise<ReportView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readReports(tx, member, { transactionId });
    });
  }
}
