import { v7 as uuidv7 } from 'uuid';
import { Id } from '../../../../domain/base/id.base';

export class OrganizationId extends Id {
  public static create(): OrganizationId {
    return new this(uuidv7());
  }
  /** @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): OrganizationId {
    return new this(id);
  }
  public static fromPersistence(id: string): OrganizationId {
    return new this(id, { fromStorage: true });
  }
}
