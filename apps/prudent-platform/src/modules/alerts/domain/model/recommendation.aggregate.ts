import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import { RecommendationAnswered, RecommendationClosed, RecommendationRecorded } from '../events';
import { RecommendationId } from '../value-objects';

export type Priority = 'low' | 'medium' | 'high';
export type ResponsibleParty = 'investee' | 'investor' | 'prudent';
export type RecommendationStatus = 'open' | 'done' | 'withdrawn';

export interface RecommendationSnapshot {
  id: string;
  tenantId: string;
  transactionId: string;
  alertId: string | null;
  title: string;
  action: string;
  priority: Priority;
  responsibleParty: ResponsibleParty;
  dueDate: string | null;
  status: RecommendationStatus;
  createdByUserId: string;
  createdAt: Date;
  investeeResponse: string | null;
  respondedByUserId: string | null;
  respondedAt: Date | null;
  closedByUserId: string | null;
  closedAt: Date | null;
  closureNote: string | null;
  updatedAt: Date;
}

type State = Omit<RecommendationSnapshot, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * A mitigation action Prudent records on a transaction (ADR-027), visible to both parties.
 *
 * - It names who is responsible and, for the investee, by when (GIAS 15.1).
 * - The investee may respond once, agreeing or not (GIAS 14.4); it sets no status.
 * - Only Prudent closes it: done with a note confirming the action, or withdrawn with a reason
 *   (GIAS 15.2: management acts, the monitor confirms).
 * - Its content never changes; a correction is a withdrawal and a new recommendation.
 */
export class Recommendation extends AggregateRoot<RecommendationId> {
  private constructor(
    id: RecommendationId,
    private state: State,
    createdAt: Date,
    updatedAt: Date,
  ) {
    super(id, createdAt, updatedAt);
  }

  static record(input: {
    tenantId: string;
    transactionId: string;
    alertId: string | null;
    title: string;
    action: string;
    priority: Priority;
    responsibleParty: ResponsibleParty;
    dueDate: string | null;
    byUserId: string;
    now: Date;
  }): Recommendation {
    const title = input.title.trim();
    const action = input.action.trim();
    if (!title || !action) throw invalid(!title ? 'title' : 'action', 'This cannot be blank.');
    if (input.responsibleParty === 'investee' && !input.dueDate)
      throw invalid('dueDate', 'An action for the investee needs a due date.');
    const r = new Recommendation(
      RecommendationId.create(),
      {
        tenantId: input.tenantId,
        transactionId: input.transactionId,
        alertId: input.alertId,
        title,
        action,
        priority: input.priority,
        responsibleParty: input.responsibleParty,
        dueDate: input.dueDate,
        status: 'open',
        createdByUserId: input.byUserId,
        investeeResponse: null,
        respondedByUserId: null,
        respondedAt: null,
        closedByUserId: null,
        closedAt: null,
        closureNote: null,
      },
      input.now,
      input.now,
    );
    r.addDomainEvent(
      new RecommendationRecorded(r.id, {
        ...r.base(),
        alertId: input.alertId,
        title,
        priority: input.priority,
        responsibleParty: input.responsibleParty,
        dueDate: input.dueDate,
        byUserId: input.byUserId,
      }),
    );
    return r;
  }

  static fromPersistence(row: RecommendationSnapshot): Recommendation {
    const { id, createdAt, updatedAt, ...state } = row;
    return new Recommendation(RecommendationId.fromPersistence(id), state, createdAt, updatedAt);
  }

  get transactionId(): string {
    return this.state.transactionId;
  }

  respond(text: string, byUserId: string, now: Date): void {
    this.requireOpen();
    if (this.state.investeeResponse !== null) throw new ApiException('recommendation_already_answered');
    const trimmed = text.trim();
    if (!trimmed) throw invalid('response', 'Say whether you agree, and how you will act.');
    this.state = { ...this.state, investeeResponse: trimmed, respondedByUserId: byUserId, respondedAt: now };
    this.touch(now);
    this.addDomainEvent(new RecommendationAnswered(this.id, { ...this.base(), byUserId }));
  }

  complete(note: string, byUserId: string, now: Date): void {
    this.close('done', note, 'note', byUserId, now);
  }

  withdraw(reason: string, byUserId: string, now: Date): void {
    this.close('withdrawn', reason, 'reason', byUserId, now);
  }

  toSnapshot(): RecommendationSnapshot {
    return { id: this.id.value, ...this.state, createdAt: this.createdAt, updatedAt: this.updatedAt };
  }

  private close(
    status: 'done' | 'withdrawn',
    text: string,
    field: string,
    byUserId: string,
    now: Date,
  ): void {
    this.requireOpen();
    const trimmed = text.trim();
    if (!trimmed) throw invalid(field, status === 'done' ? 'Say how the action was confirmed.' : 'Say why.');
    this.state = { ...this.state, status, closedByUserId: byUserId, closedAt: now, closureNote: trimmed };
    this.touch(now);
    this.addDomainEvent(
      new RecommendationClosed(this.id, { ...this.base(), status, byUserId, note: trimmed }),
    );
  }

  private requireOpen(): void {
    if (this.state.status !== 'open')
      throw new ApiException('recommendation_not_open', {
        message: `This recommendation is ${this.state.status}.`,
        meta: { status: this.state.status },
      });
  }

  private base() {
    return { recommendationId: this.id.value, transactionId: this.state.transactionId };
  }
}

function invalid(field: string, message: string): ApiException {
  return new ApiException('validation_failed', {
    message: '1 field needs attention.',
    fields: [{ field, code: 'invalid_value', message }],
  });
}
