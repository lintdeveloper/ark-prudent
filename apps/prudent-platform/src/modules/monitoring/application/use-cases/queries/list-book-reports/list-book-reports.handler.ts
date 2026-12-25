import { Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readReports } from '../../../../infrastructure/persistence/report-read';
import { ListBookReportsQuery } from './list-book-reports.query';

/**
 * Reports across every transaction the caller can see (ADR-032): Prudent's work queue, e.g.
 * `?status=submitted` is what awaits verification. Outside Prudent: published and superseded only,
 * whatever the filter asks for.
 */
@Injectable()
export class ListBookReportsHandler implements IUseCase<ListBookReportsQuery, ReportView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, filter }: ListBookReportsQuery): Promise<ReportView[]> {
    return this.membership.asMember(actor, (tx, { member }) => readReports(tx, member, filter));
  }
}
