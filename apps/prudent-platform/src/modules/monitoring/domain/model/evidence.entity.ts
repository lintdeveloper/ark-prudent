import type { EvidenceKind, EvidenceContentType, ValueSource } from './types';
import { Entity } from '../../../../domain/base/entity.base';
import { EvidenceId } from '../value-objects';

export interface EvidenceSnapshot {
  id: string;
  kind: EvidenceKind;
  fileName: string;
  contentType: EvidenceContentType;
  size: number;
  sha256: string;
  uploadedByUserId: string;
  uploadedAt: Date;
  capturedAt: Date | null;
  capturedAtSource: ValueSource | null;
  latitude: number | null;
  longitude: number | null;
  locationSource: ValueSource | null;
}

/**
 * A file attached to a report while it is a draft. An entity inside the MonitoringReport aggregate:
 * created only through `attachEvidence`, never changed afterwards. Its content lives outside the
 * database, addressed by `sha256`, so the row and the bytes can be checked against each other.
 */
export class Evidence extends Entity<EvidenceId> {
  private constructor(
    id: EvidenceId,
    private readonly props: Omit<EvidenceSnapshot, 'id'>,
  ) {
    super(id, props.uploadedAt, props.uploadedAt);
  }

  static attach(props: Omit<EvidenceSnapshot, 'id'>): Evidence {
    return new Evidence(EvidenceId.create(), props);
  }

  static fromPersistence(row: EvidenceSnapshot): Evidence {
    const { id, ...props } = row;
    return new Evidence(EvidenceId.fromPersistence(id), props);
  }

  get sha256(): string {
    return this.props.sha256;
  }

  toSnapshot(): EvidenceSnapshot {
    return { id: this.id.value, ...this.props };
  }
}
