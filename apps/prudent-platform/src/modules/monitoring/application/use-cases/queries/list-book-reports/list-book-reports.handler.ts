import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readReportPage } from '../../../../infrastructure/persistence/report-read';
import { ListBookReportsQuery } from './list-book-reports.query';

/**
 * Reports across every transaction the caller can see (ADR-032): Prudent's work queue, e.g.
 * `?status=submitted` is what awaits verification. Outside Prudent: published and superseded only,
 * whatever the filter asks for.
 */
@Injectable()
export class ListBookReportsHandler implements IUseCase<ListBookReportsQuery, Page<ReportView>> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, filter, page }: ListBookReportsQuery): Promise<Page<ReportView>> {
    return this.membership.asMember(actor, (tx, { member }) => readReportPage(tx, member, filter, page));
  }
}
