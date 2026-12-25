import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '@ark-prudent/auth';
import type { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import type { MembershipService } from '../../../../../organizations/application/membership.service';
import type { IMonitoringReportRepository } from '../../../../domain/repositories';
import type { EvidenceStorage } from '../../../ports/evidence-storage.port';
import { AttachEvidenceCommand } from './attach-evidence.command';
import { AttachEvidenceHandler } from './attach-evidence.handler';

const report = {
  assertAcceptsEvidence: vi.fn(),
  attachEvidence: vi.fn(),
  pullDomainEvents: vi.fn(() => []),
};
vi.mock('../../../report-access', () => ({
  loadReportForUpdate: vi.fn(async () => report),
  reportView: vi.fn(async (_tx: unknown, _m: unknown, id: string) => ({ id })),
}));

const T0 = new Date('2026-12-25T10:00:00.000Z');
const STORAGE_TAKES_MS = 4_000;
const REPORT_ID = '018f4be0-0000-7000-8000-0000000000aa';
const pdf = Buffer.from('%PDF-1.7 evidence');

function handler(storage: EvidenceStorage) {
  const member = { userId: 'user-analyst', role: 'prudent_analyst', organization: { type: 'prudent' } };
  const membership = {
    asMember: (_actor: unknown, fn: (tx: unknown, ctx: unknown) => unknown) =>
      fn({}, { member, scope: { tenantId: 'tenant-1' } }),
  } as unknown as MembershipService;
  const audit = { recordEvents: vi.fn() } as unknown as AuditTrailService;
  const reports = { saveInTransaction: vi.fn() } as unknown as IMonitoringReportRepository;
  return new AttachEvidenceHandler(membership, audit, reports, storage);
}

describe('AttachEvidenceHandler', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it('records the time the change began, not the time the storage write finished', async () => {
    const storage: EvidenceStorage = {
      put: vi.fn(async () => {
        vi.setSystemTime(T0.getTime() + STORAGE_TAKES_MS); // a slow bucket
        return 'sha256-of-bytes';
      }),
      get: vi.fn(),
    };
    await handler(storage).execute(
      new AttachEvidenceCommand(
        {} as ActorContext,
        REPORT_ID,
        { buffer: pdf, originalname: 'a.pdf', size: pdf.length },
        {
          kind: 'document',
        },
      ),
    );
    expect(report.attachEvidence).toHaveBeenCalledTimes(1);
    const [evidence, byUserId, at] = report.attachEvidence.mock.calls[0] as [
      { sha256: string },
      string,
      Date,
    ];
    expect(evidence.sha256).toBe('sha256-of-bytes');
    expect(byUserId).toBe('user-analyst');
    expect(at.toISOString()).toBe(T0.toISOString());
  });

  it('asks the report whether it accepts evidence BEFORE any bytes are stored', async () => {
    const storage: EvidenceStorage = { put: vi.fn(async () => 'sha'), get: vi.fn() };
    report.assertAcceptsEvidence.mockImplementationOnce(() => {
      throw new Error('published reports take no evidence');
    });
    await expect(
      handler(storage).execute(
        new AttachEvidenceCommand(
          {} as ActorContext,
          REPORT_ID,
          { buffer: pdf, originalname: 'a.pdf', size: pdf.length },
          {
            kind: 'document',
          },
        ),
      ),
    ).rejects.toThrow('published reports take no evidence');
    expect(storage.put).not.toHaveBeenCalled();
  });
});
