import { Id } from '../../../../domain/base/id.base';

export class MembershipId extends Id {
  /** @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): MembershipId {
    return new this(id);
  }
  public static fromPersistence(id: string): MembershipId {
    return new this(id, { fromStorage: true });
  }
}
