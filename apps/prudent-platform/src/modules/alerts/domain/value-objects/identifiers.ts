import { v7 as uuidv7 } from 'uuid';
import { Id } from '../../../../domain/base/id.base';

export class RiskAlertId extends Id {
  public static create(): RiskAlertId {
    return new this(uuidv7());
  }
  /** @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): RiskAlertId {
    return new this(id);
  }
  public static fromPersistence(id: string): RiskAlertId {
    return new this(id, { fromStorage: true });
  }
}

export class AlertObservationId extends Id {
  public static create(): AlertObservationId {
    return new this(uuidv7());
  }
}

export class RecommendationId extends Id {
  public static create(): RecommendationId {
    return new this(uuidv7());
  }
  public static fromString(id: string): RecommendationId {
    return new this(id);
  }
  public static fromPersistence(id: string): RecommendationId {
    return new this(id, { fromStorage: true });
  }
}
