import { validate as isUuid } from 'uuid';
import { ValueObject } from './value-object.base';

interface Props {
  value: string;
}

/**
 * Base for typed identifiers. Each aggregate and entity has its own subclass, so a `TransactionId`
 * cannot be passed where an `InvitationId` is expected. New ids are UUIDv7 (time-ordered).
 *
 * Subclasses expose `create()` (mint a new id), `fromString()` (an id from outside, validated) and
 * `fromPersistence()` (an id read back from the database, which already guarantees its form).
 */
export abstract class Id extends ValueObject<Props> {
  protected constructor(id: string, { fromStorage = false } = {}) {
    if (!id) throw new RangeError('an id cannot be empty');
    if (!fromStorage && !isUuid(id)) throw new RangeError(`not a valid id: ${id}`);
    super({ value: id });
  }

  get value(): string {
    return this.props.value;
  }

  override toString(): string {
    return this.props.value;
  }
}
