import { ValueObject } from './value-object.base';

/** Base for entities: things with an identity that persists while their attributes change. */
export abstract class Entity<TId> {
  protected readonly _id: TId;
  protected _createdAt: Date;
  protected _updatedAt: Date;

  constructor(id: TId, createdAt?: Date, updatedAt?: Date) {
    this._id = id;
    this._createdAt = createdAt ?? new Date();
    this._updatedAt = updatedAt ?? this._createdAt;
  }

  get id(): TId {
    return this._id;
  }

  get createdAt(): Date {
    return this._createdAt;
  }

  get updatedAt(): Date {
    return this._updatedAt;
  }

  protected touch(at: Date = new Date()): void {
    this._updatedAt = at;
  }

  /** Two entities are the same when they are the same kind and have the same id. */
  public equals(other?: Entity<TId>): boolean {
    if (!other || other.constructor !== this.constructor) return false;
    if (this._id instanceof ValueObject) return this._id.equals(other._id as ValueObject<unknown>);
    return this._id === other._id;
  }
}
