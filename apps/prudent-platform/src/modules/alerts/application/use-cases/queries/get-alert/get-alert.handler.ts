import { Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { alertView } from '../../../alert-access';
import { GetAlertQuery } from './get-alert.query';

/** One alert with every observation, if the caller can see its transaction. */
@Injectable()
export class GetAlertHandler implements IUseCase<GetAlertQuery, AlertView> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, alertId }: GetAlertQuery): Promise<AlertView> {
    return this.membership.asMember(actor, (tx, { member }) => alertView(tx, member, alertId));
  }
}
