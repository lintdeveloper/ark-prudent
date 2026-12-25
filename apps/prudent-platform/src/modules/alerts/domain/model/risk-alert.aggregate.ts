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
  thresholdBps: number | null;
  raisedAt: Date;
  raisedByReportId: string | null;
  /** ADR-032: a manual alert's person, title and detail; a milestone alert's milestone; a scheduled rule's reading. */
  raisedByUserId: string | null;
  milestoneId: string | null;
  title: string | null;
  detail: string | null;
  facts: Record<string, unknown> | null;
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
        ...NO_ORIGIN,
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

  /** Prudent raises an alert from what it saw (ADR-032). Never cleared by a rule: a person resolves it. */
  static raiseManually(input: {
    tenantId: string;
    transactionId: string;
    title: string;
    detail: string;
    severity: AlertSeverity;
    byUserId: string;
    now: Date;
  }): RiskAlert {
    const title = input.title.trim();
    const detail = input.detail.trim();
    if (!title || !detail)
      throw new ApiException('validation_failed', {
        fields: [
          ...(title ? [] : [{ field: 'title', code: 'invalid_value', message: 'Say what the risk is.' }]),
          ...(detail ? [] : [{ field: 'detail', code: 'invalid_value', message: 'Say what was seen.' }]),
        ],
      });
    const alert = new RiskAlert(
      RiskAlertId.create(),
      {
        ...fresh(input.tenantId, input.transactionId, 'manual', input.severity),
        thresholdBps: null,
        raisedByUserId: input.byUserId,
        title,
        detail,
      },
      input.now,
      input.now,
    );
    alert.addDomainEvent(
      new AlertRaised(alert.id, {
        ...alert.base(),
        severity: input.severity,
        title,
        detail,
        byUserId: input.byUserId,
      }),
    );
    return alert;
  }

  /** A scheduled rule (adverse_price, milestone_overdue) finds its condition breached. */
  static raiseFor(input: {
    tenantId: string;
    transactionId: string;
    condition: Breach;
    now: Date;
  }): RiskAlert {
    const c = input.condition;
    const alert = new RiskAlert(
      RiskAlertId.create(),
      {
        ...fresh(input.tenantId, input.transactionId, c.rule, c.severity),
        thresholdBps: c.thresholdBps,
        milestoneId: c.milestoneId,
        title: c.title,
        facts: c.facts,
      },
      input.now,
      input.now,
    );
    alert.addDomainEvent(new AlertRaised(alert.id, { ...alert.base(), severity: c.severity, ...c.facts }));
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
    if (this.state.rule !== 'procurement_shortfall')
      throw new Error('only a shortfall alert follows reports');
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

  /**
   * A scheduled rule's re-evaluation: still breached (the reading and severity follow it, and a
   * cleared alert reopens), or no longer (it clears, awaiting a person's resolution, as a shortfall
   * does). Returns what changed, or null if nothing did.
   */
  follow(
    reading: Breach | { breached: false; facts: Record<string, unknown> | null },
    now: Date,
  ): 'observed' | 'reopened' | 'cleared' | null {
    if (this.state.rule !== 'adverse_price' && this.state.rule !== 'milestone_overdue')
      throw new Error('only a scheduled rule is re-evaluated');
    if (this.state.status === 'resolved') throw new Error('a resolved alert is never re-evaluated');
    if (reading.breached) {
      const reopening = this.state.status === 'cleared';
      const changed =
        reopening || reading.severity !== this.state.severity || !sameFacts(reading.facts, this.state.facts);
      if (!changed) return null;
      const previousSeverity = this.state.severity;
      this.state = {
        ...this.state,
        severity: reading.severity,
        facts: reading.facts,
        status: reopening ? 'open' : this.state.status,
        clearedAt: null,
      };
      this.touch(now);
      const payload = { ...this.base(), severity: reading.severity, ...reading.facts };
      this.addDomainEvent(
        reopening
          ? new AlertReopened(this.id, payload)
          : new AlertObserved(this.id, { ...payload, previousSeverity }),
      );
      return reopening ? 'reopened' : 'observed';
    }
    if (this.state.status === 'cleared') return null;
    // The alert keeps the reading that breached: a milestone moved forward must still show the
    // date it was overdue against (review fix). The clearing reading goes to the audit trail.
    this.state = { ...this.state, status: 'cleared', clearedAt: now };
    this.touch(now);
    this.addDomainEvent(
      new AlertCleared(this.id, {
        ...this.base(),
        severity: null,
        ...(reading.facts ?? this.state.facts ?? {}),
      }),
    );
    return 'cleared';
  }

  get rule(): AlertRule {
    return this.state.rule;
  }

  get milestoneId(): string | null {
    return this.state.milestoneId;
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

/** A scheduled rule's condition, breached. `facts` is the reading shown on the alert and recorded. */
export type Breach = {
  breached: true;
  rule: 'adverse_price' | 'milestone_overdue';
  severity: AlertSeverity;
  thresholdBps: number | null;
  milestoneId: string | null;
  title: string;
  facts: Record<string, unknown>;
};

const NO_ORIGIN = {
  raisedByUserId: null,
  milestoneId: null,
  title: null,
  detail: null,
  facts: null,
} as const;

function fresh(tenantId: string, transactionId: string, rule: AlertRule, severity: AlertSeverity): State {
  return {
    tenantId,
    transactionId,
    rule,
    status: 'open',
    severity,
    thresholdBps: null,
    raisedByReportId: null,
    ...NO_ORIGIN,
    acknowledgedByUserId: null,
    acknowledgedAt: null,
    acknowledgedNote: null,
    clearedAt: null,
    clearedByReportId: null,
    resolvedByUserId: null,
    resolvedAt: null,
    resolutionReason: null,
  };
}

const sameFacts = (a: Record<string, unknown>, b: Record<string, unknown> | null) =>
  b !== null && JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());
