import { v7 as uuidv7 } from 'uuid';
import { Id } from '../../../../domain/base/id.base';

/** One revision of a monitoring report. */
export class MonitoringReportId extends Id {
  public static create(): MonitoringReportId {
    return new this(uuidv7());
  }

  /** An id received from outside (a route or a request). @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): MonitoringReportId {
    return new this(id);
  }

  public static fromPersistence(id: string): MonitoringReportId {
    return new this(id, { fromStorage: true });
  }
}

/** One evidence file attached to a report. */
export class EvidenceId extends Id {
  public static create(): EvidenceId {
    return new this(uuidv7());
  }

  public static fromString(id: string): EvidenceId {
    return new this(id);
  }

  public static fromPersistence(id: string): EvidenceId {
    return new this(id, { fromStorage: true });
  }
}

/** One return of a submitted report to draft. */
export class ReportReturnId extends Id {
  public static create(): ReportReturnId {
    return new this(uuidv7());
  }

  public static fromPersistence(id: string): ReportReturnId {
    return new this(id, { fromStorage: true });
  }
}
