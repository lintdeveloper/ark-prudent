import { Inject, Injectable } from '@nestjs/common';
import { AlertEmailNotifier } from '../../../alert-email-notifier';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import { appMetrics } from '@ark-prudent/telemetry';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { requireActiveTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { RiskAlert } from '../../../../domain/model';
import { type IRiskAlertRepository, RISK_ALERT_REPOSITORY } from '../../../../domain/repositories';
import { alertView } from '../../../alert-access';
import { RaiseAlertCommand } from './raise-alert.command';

/**
 * Prudent raises an alert from what it saw: a site visit, a call, a news report (ADR-032). Only on
 * an active transaction. It is never cleared by a rule; a person resolves it.
 */
@Injectable()
export class RaiseAlertHandler implements IUseCase<RaiseAlertCommand, AlertView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
    private readonly emails: AlertEmailNotifier,
  ) {}

  async execute({ actor, transactionId, input }: RaiseAlertCommand): Promise<AlertView> {
    const view = await this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      // Visible and still active, locked FOR SHARE against a closure (ADR-033).
      await requireActiveTransaction(tx, member, transactionId);
      const alert = RiskAlert.raiseManually({
        tenantId: scope.tenantId,
        transactionId,
        title: input.title,
        detail: input.detail,
        severity: input.severity,
        byUserId: member.userId,
        now: new Date(),
      });
      await this.alerts.createInTransaction(alert, tx);
      await this.audit.recordEvents(tx, scope, alert);
      await this.emails.alertRaised(tx, scope.tenantId, alert.id.value);
      return alertView(tx, member, alert.id.value);
    });
    appMetrics.alertRaised(view.rule);
    return view;
  }
}
