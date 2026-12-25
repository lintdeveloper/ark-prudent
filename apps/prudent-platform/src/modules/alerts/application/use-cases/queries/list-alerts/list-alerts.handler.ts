import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAlertPage } from '../../../../infrastructure/persistence/alert-read';
import { ListAlertsQuery } from './list-alerts.query';

/** Alerts on every transaction the caller can see, newest first. */
@Injectable()
export class ListAlertsHandler implements IUseCase<ListAlertsQuery, Page<AlertView>> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, page, status, rule }: ListAlertsQuery): Promise<Page<AlertView>> {
    return this.membership.asMember(actor, (tx, { member }) =>
      readAlertPage(tx, member, { status, rule }, page),
    );
  }
}
