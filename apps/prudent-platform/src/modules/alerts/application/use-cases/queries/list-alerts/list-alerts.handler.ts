import { Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAlerts } from '../../../../infrastructure/persistence/alert-read';
import { ListAlertsQuery } from './list-alerts.query';

/** Alerts on every transaction the caller can see, newest first. */
@Injectable()
export class ListAlertsHandler implements IUseCase<ListAlertsQuery, AlertView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, status, rule }: ListAlertsQuery): Promise<AlertView[]> {
    return this.membership.asMember(actor, (tx, { member }) => readAlerts(tx, member, { status, rule }));
  }
}
