import { Inject, Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentStaff } from '../../../../../organizations/domain/membership';
import { type IRiskAlertRepository, RISK_ALERT_REPOSITORY } from '../../../../domain/repositories';
import { RiskAlertId } from '../../../../domain/value-objects';
import { alertNotFound, alertView } from '../../../alert-access';
import { ResolveAlertCommand } from './resolve-alert.command';

/** Only a person resolves an alert, with a reason; from open, acknowledged or cleared. */
@Injectable()
export class ResolveAlertHandler implements IUseCase<ResolveAlertCommand, AlertView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
  ) {}

  execute({ actor, alertId, reason }: ResolveAlertCommand): Promise<AlertView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentStaff(member);
      const alert = await this.alerts.findByIdForUpdate(RiskAlertId.fromString(alertId), tx);
      if (!alert) throw alertNotFound();
      alert.resolve(member.userId, reason, new Date());
      await this.alerts.saveInTransaction(alert, tx);
      await this.audit.recordEvents(tx, scope, alert);
      return alertView(tx, member, alertId);
    });
  }
}
