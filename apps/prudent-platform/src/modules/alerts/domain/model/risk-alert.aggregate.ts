import type { AlertRule, AlertSeverity, AlertStatus } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  AlertAcknowledged,
  AlertCleared,
  AlertObserved,
  AlertRaised,
  AlertReopened,
  AlertResolved,
} from '../events';
import { AlertObservationId, RiskAlertId } from '../value-objects';
import type { ShortfallEvaluation } from './shortfall';

/** One published report's reading for this alert (stored as an append-only row). */
export interface AlertObservation {
  id: AlertObservationId;
  reportId: string;
  expectedVolume: string;
  verifiedVolume: string;
  shortfallBps: number;
  thresholdBps: number;
  severity: AlertSeverity | null;
  at: Date;
}

/** What a published report says, as the alert needs it. */
export interface Reading {
  reportId: string;
  expectedVolume: string;
  verifiedVolume: string;
  thresholdBps: number;
  evaluation: ShortfallEvaluation;
}

export interface RiskAlertSnapshot {
  id: string;
  tenantId: string;
  transactionId: string;
  rule: AlertRule;
  status: AlertStatus;
  severity: AlertSeverity;
  thresholdBps: number;
  raisedAt: Date;
  raisedByReportId: string;
  acknowledgedByUserId: string | null;
  acknowledgedAt: Date | null;
  acknowledgedNote: string | null;
  clearedAt: Date | null;
  clearedByReportId: string | null;
  resolvedByUserId: string | null;
  resolvedAt: Date | null;
  resolutionReason: string | null;
  updatedAt: Date;
}

type State = Omit<RiskAlertSnapshot, 'id' | 'raisedAt' | 'updatedAt'>;

/**
 * A risk alert (ADR-027): raised automatically by a published report that breaches the rule, then
 * followed by every later published report on the same transaction.
 *
 * - One unresolved alert per transaction and rule (the dedup key); a resolved alert never reopens,
 *   so a breach after resolution raises a new one (PagerDuty dedup semantics).
 * - Every reading is kept as an observation; nothing is overwritten (ECB NPL guidance 3.6.3).
 * - Back within the threshold, the alert is CLEARED, not resolved: a person decides the risk is
 *   over and says why (EBA GL/2020/06 para 276). A breach while cleared reopens it.
 * - Only Prudent acknowledges and resolves; drafts never reach an alert.
 */
export class RiskAlert extends AggregateRoot<RiskAlertId> {
  private readonly _newObservations: AlertObservation[] = [];

  private constructor(
    id: RiskAlertId,
    private state: State,
    raisedAt: Date,
    updatedAt: Date,
  ) {
    super(id, raisedAt, updatedAt);
  }

  static raise(input: {
    tenantId: string;
    transactionId: string;
    rule: AlertRule;
    reading: Reading;
    now: Date;
  }): RiskAlert {
    const { reading } = input;
    if (!reading.evaluation.breached || !reading.evaluation.severity)
      throw new Error('an alert is raised only by a breach');
    const alert = new RiskAlert(
      RiskAlertId.create(),
      {
        tenantId: input.tenantId,
        transactionId: input.transactionId,
        rule: input.rule,
        status: 'open',
        severity: reading.evaluation.severity,
        thresholdBps: reading.thresholdBps,
        raisedByReportId: reading.reportId,
        acknowledgedByUserId: null,
        acknowledgedAt: null,
        acknowledgedNote: null,
        clearedAt: null,
        clearedByReportId: null,
        resolvedByUserId: null,
        resolvedAt: null,
        resolutionReason: null,
      },
      input.now,
      input.now,
    );
    alert.record(reading, input.now);
    alert.addDomainEvent(new AlertRaised(alert.id, { ...alert.base(), ...observed(reading) }));
    return alert;
  }

  static fromPersistence(row: RiskAlertSnapshot): RiskAlert {
    const { id, raisedAt, updatedAt, ...state } = row;
    return new RiskAlert(RiskAlertId.fromPersistence(id), state, raisedAt, updatedAt);
  }

  get status(): AlertStatus {
    return this.state.status;
  }

  get transactionId(): string {
    return this.state.transactionId;
  }

  /** Follow a later published report on this transaction. */
  observe(reading: Reading, now: Date): void {
    if (this.state.status === 'resolved') throw new Error('a resolved alert is never observed again');
    this.record(reading, now);
    const { evaluation } = reading;
    if (evaluation.breached && evaluation.severity) {
      const previousSeverity = this.state.severity;
      const reopening = this.state.status === 'cleared';
      this.state = {
        ...this.state,
        severity: evaluation.severity,
        status: reopening ? 'open' : this.state.status,
        clearedAt: null,
        clearedByReportId: null,
      };
      this.addDomainEvent(
        reopening
          ? new AlertReopened(this.id, { ...this.base(), ...observed(reading) })
          : new AlertObserved(this.id, { ...this.base(), ...observed(reading), previousSeverity }),
      );
    } else if (this.state.status !== 'cleared') {
      this.state = { ...this.state, status: 'cleared', clearedAt: now, clearedByReportId: reading.reportId };
      this.addDomainEvent(new AlertCleared(this.id, { ...this.base(), ...observed(reading) }));
    }
    this.touch(now);
  }

  acknowledge(byUserId: string, note: string | null, now: Date): void {
    if (this.state.status !== 'open')
      throw new ApiException('alert_not_open', {
        message: `This alert is ${this.state.status}; only an open alert can be acknowledged.`,
        meta: { status: this.state.status },
      });
    const trimmed = note?.trim() || null;
    this.state = {
      ...this.state,
      status: 'acknowledged',
      acknowledgedByUserId: byUserId,
      acknowledgedAt: now,
      acknowledgedNote: trimmed,
    };
    this.touch(now);
    this.addDomainEvent(new AlertAcknowledged(this.id, { ...this.base(), byUserId, note: trimmed }));
  }

  resolve(byUserId: string, reason: string, now: Date): void {
    if (this.state.status === 'resolved') throw new ApiException('alert_already_resolved');
    const trimmed = reason.trim();
    if (!trimmed)
      throw new ApiException('validation_failed', {
        message: '1 field needs attention.',
        fields: [{ field: 'reason', code: 'invalid_value', message: 'Say why the risk is resolved.' }],
      });
    this.state = {
      ...this.state,
      status: 'resolved',
      resolvedByUserId: byUserId,
      resolvedAt: now,
      resolutionReason: trimmed,
      clearedAt: null,
      clearedByReportId: null,
    };
    this.touch(now);
    this.addDomainEvent(new AlertResolved(this.id, { ...this.base(), byUserId, reason: trimmed }));
  }

  newObservations(): readonly AlertObservation[] {
    return [...this._newObservations];
  }

  toSnapshot(): RiskAlertSnapshot {
    return { id: this.id.value, ...this.state, raisedAt: this.createdAt, updatedAt: this.updatedAt };
  }

  private record(reading: Reading, now: Date): void {
    this._newObservations.push({
      id: AlertObservationId.create(),
      reportId: reading.reportId,
      expectedVolume: reading.expectedVolume,
      verifiedVolume: reading.verifiedVolume,
      shortfallBps: reading.evaluation.shortfallBps,
      thresholdBps: reading.thresholdBps,
      severity: reading.evaluation.severity,
      at: now,
    });
  }

  private base() {
    return { alertId: this.id.value, transactionId: this.state.transactionId, rule: this.state.rule };
  }
}

function observed(r: Reading) {
  return {
    reportId: r.reportId,
    shortfallBps: r.evaluation.shortfallBps,
    thresholdBps: r.thresholdBps,
    severity: r.evaluation.severity,
  };
}
