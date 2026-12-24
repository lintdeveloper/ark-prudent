import { describe, expect, it } from 'vitest';
import { type ApprovalRequest, cancel, castVote, expireIfDue } from './approval-request';

const t0 = new Date('2026-12-24T10:00:00Z');
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: 'apr_1',
  actionDigest: 'sha256:aaa',
  status: 'pending',
  expiresAt: at(240),
  rule: {
    quorum: 2,
    eligibleApprovers: new Set(['f1', 'f2', 'f3', 'ada']),
    excluded: new Set(['ada']),
    rejectionIsVeto: true,
  },
  votes: [],
  ...over,
});
const approve = (approver: string, min = 1) => ({
  approver,
  decision: 'approve' as const,
  actionDigest: 'sha256:aaa',
  at: at(min),
});

describe('castVote', () => {
  it('approves once quorum is met, and not before', () => {
    const one = castVote(request(), approve('f1'));
    expect(one.status).toBe('pending');
    expect(castVote(one, approve('f2', 2)).status).toBe('approved');
  });

  it('counts a person once: a second vote by the same approver is refused', () => {
    const one = castVote(request(), approve('f1'));
    expect(() => castVote(one, approve('f1', 2))).toThrow(
      expect.objectContaining({ reason: 'already_voted' }),
    );
  });

  it('enforces separation of duties even for an eligible approver', () => {
    expect(() => castVote(request(), approve('ada'))).toThrow(
      expect.objectContaining({ reason: 'separation_of_duties' }),
    );
  });

  it('refuses a vote on a different action than the one requested', () => {
    expect(() => castVote(request(), { ...approve('f1'), actionDigest: 'sha256:bbb' })).toThrow(
      expect.objectContaining({ reason: 'action_changed' }),
    );
  });

  it('lets a single rejection veto when the rule says so', () => {
    const one = castVote(request(), approve('f1'));
    expect(castVote(one, { ...approve('f2', 2), decision: 'reject' }).status).toBe('rejected');
  });

  it('rejects as soon as quorum becomes unreachable', () => {
    const r = request({
      rule: {
        quorum: 2,
        eligibleApprovers: new Set(['f1', 'f2']),
        excluded: new Set(),
        rejectionIsVeto: false,
      },
    });
    expect(castVote(r, { ...approve('f1'), decision: 'reject' }).status).toBe('rejected');
  });

  it('refuses votes after expiry and on closed requests', () => {
    expect(() => castVote(request(), approve('f1', 240))).toThrow(
      expect.objectContaining({ reason: 'expired' }),
    );
    expect(() => castVote(request({ status: 'approved' }), approve('f1'))).toThrow(
      expect.objectContaining({ reason: 'not_pending' }),
    );
  });
});

describe('expiry and cancellation', () => {
  it('expires to a non-approving state', () => {
    expect(expireIfDue(request(), at(240)).status).toBe('expired');
    expect(expireIfDue(request(), at(239)).status).toBe('pending');
  });

  it('cancels only pending requests', () => {
    expect(cancel(request()).status).toBe('cancelled');
    expect(() => cancel(request({ status: 'approved' }))).toThrow();
  });
});
