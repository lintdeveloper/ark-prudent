import { Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { reportView } from '../../../report-access';
import { GetReportQuery } from './get-report.query';

@Injectable()
export class GetReportHandler implements IUseCase<GetReportQuery, ReportView> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, reportId }: GetReportQuery): Promise<ReportView> {
    return this.membership.asMember(actor, (tx, { member }) => reportView(tx, member, reportId));
  }
}
