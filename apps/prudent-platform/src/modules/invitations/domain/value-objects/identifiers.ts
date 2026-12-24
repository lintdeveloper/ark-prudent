import { v7 as uuidv7 } from 'uuid';
import { Id } from '../../../../domain/base/id.base';

/** An invitation's identity. */
export class InvitationId extends Id {
  public static create(): InvitationId {
    return new this(uuidv7());
  }

  /** An id received from outside (a route or a request). @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): InvitationId {
    return new this(id);
  }

  /** An id read back from the database. */
  public static fromPersistence(id: string): InvitationId {
    return new this(id, { fromStorage: true });
  }
}
