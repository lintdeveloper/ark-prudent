import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { readReportPage } from '../../../../infrastructure/persistence/report-read';
import { ListReportsQuery } from './list-reports.query';

/** Reports on a visible transaction. Outside Prudent: published and superseded only. */
@Injectable()
export class ListReportsHandler implements IUseCase<ListReportsQuery, Page<ReportView>> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId, page }: ListReportsQuery): Promise<Page<ReportView>> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readReportPage(tx, member, { transactionId }, page);
    });
  }
}
