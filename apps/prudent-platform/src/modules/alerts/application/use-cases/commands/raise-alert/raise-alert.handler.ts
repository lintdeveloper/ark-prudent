import { Inject, Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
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
  ) {}

  execute({ actor, transactionId, input }: RaiseAlertCommand): Promise<AlertView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      await requireVisibleTransaction(tx, member, transactionId);
      const [t] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM transactions WHERE id = ${transactionId}::uuid`;
      if (t?.status !== 'active')
        throw new ApiException('transaction_closed', { message: 'The transaction is closed.' });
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
      return alertView(tx, member, alert.id.value);
    });
  }
}
