import type { DomainEvent } from './domain-event.base';
import { Entity } from './entity.base';

/**
 * Base for aggregate roots: the one entity through which a cluster of objects is changed, and the
 * keeper of its invariants. Changes raise domain events, buffered until the application layer pulls
 * them after the change is saved.
 */
export abstract class AggregateRoot<TId> extends Entity<TId> {
  private _domainEvents: DomainEvent<TId, unknown>[] = [];

  aggregateId(): TId {
    return this._id;
  }

  /** A copy: the buffer itself changes only through `addDomainEvent` and `pullDomainEvents`. */
  get domainEvents(): ReadonlyArray<DomainEvent<TId, unknown>> {
    return this._domainEvents.slice();
  }

  protected addDomainEvent(event: DomainEvent<TId, unknown>): void {
    this._domainEvents.push(event);
  }

  public clearDomainEvents(): void {
    this._domainEvents = [];
  }

  /** Returns the buffered events and empties the buffer, so each is handled once. */
  public pullDomainEvents(): DomainEvent<TId, unknown>[] {
    const events = this._domainEvents.slice();
    this._domainEvents = [];
    return events;
  }
}
