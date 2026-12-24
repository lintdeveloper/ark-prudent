/**
 * Something that happened to an aggregate, raised by the aggregate itself. The application layer
 * pulls the events after a successful change and records them (audit trail, outbox).
 */
export abstract class DomainEvent<TId = string, TPayload = Record<string, unknown>> {
  public readonly occurredOn: Date;

  constructor(
    public readonly aggregateId: TId,
    public readonly payload: TPayload,
    occurredOn?: Date,
  ) {
    this.occurredOn = occurredOn ?? new Date();
  }

  /** The stable name, e.g. `repayment.recorded`. Also the audit action. */
  abstract getEventName(): string;
}
