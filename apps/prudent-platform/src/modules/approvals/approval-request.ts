/**
 * Human approval as a pure state machine. Persistence, notification and timers come in milestone 3;
 * the rules below are what those layers must not get wrong, so they are fixed and tested first.
 */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';

export type ApproverRule = {
  /** Approvals needed. */
  quorum: number;
  /** People eligible to vote. */
  eligibleApprovers: ReadonlySet<string>;
  /** Separation of duties: people who may NOT vote on this request (requester, delegating principal...). */
  excluded: ReadonlySet<string>;
  /** A single rejection ends the request. */
  rejectionIsVeto: boolean;
};

export type Vote = { approver: string; decision: 'approve' | 'reject'; actionDigest: string; at: Date };

export type ApprovalRequest = {
  id: string;
  actionDigest: string;
  status: ApprovalStatus;
  expiresAt: Date;
  rule: ApproverRule;
  votes: readonly Vote[];
};

export type VoteRefusal =
  'not_pending' | 'expired' | 'not_eligible' | 'separation_of_duties' | 'already_voted' | 'action_changed';

export class VoteRefused extends Error {
  override readonly name = 'VoteRefused';
  constructor(readonly reason: VoteRefusal) {
    super(`vote refused: ${reason}`);
  }
}

export function castVote(request: ApprovalRequest, vote: Vote): ApprovalRequest {
  if (request.status !== 'pending') throw new VoteRefused('not_pending');
  if (vote.at >= request.expiresAt) throw new VoteRefused('expired');
  if (request.rule.excluded.has(vote.approver)) throw new VoteRefused('separation_of_duties');
  if (!request.rule.eligibleApprovers.has(vote.approver)) throw new VoteRefused('not_eligible');
  if (request.votes.some((v) => v.approver === vote.approver)) throw new VoteRefused('already_voted');
  // A vote is about the exact action the approver saw. If the action changed, the vote is void.
  if (vote.actionDigest !== request.actionDigest) throw new VoteRefused('action_changed');

  const votes = [...request.votes, vote];
  const approvals = votes.filter((v) => v.decision === 'approve').length;
  const rejections = votes.filter((v) => v.decision === 'reject').length;
  const remainingVoters = [...request.rule.eligibleApprovers].filter(
    (p) => !request.rule.excluded.has(p) && !votes.some((v) => v.approver === p),
  ).length;

  let status: ApprovalStatus = 'pending';
  if (request.rule.rejectionIsVeto && rejections > 0) status = 'rejected';
  else if (approvals >= request.rule.quorum) status = 'approved';
  else if (approvals + remainingVoters < request.rule.quorum) status = 'rejected'; // quorum now unreachable
  return { ...request, votes, status };
}

/** Expiry REJECTS; it never approves by default. */
export function expireIfDue(request: ApprovalRequest, now: Date): ApprovalRequest {
  return request.status === 'pending' && now >= request.expiresAt
    ? { ...request, status: 'expired' }
    : request;
}

/** Cancellation (e.g. the delegation was revoked) is only possible while pending. */
export function cancel(request: ApprovalRequest): ApprovalRequest {
  if (request.status !== 'pending') throw new VoteRefused('not_pending');
  return { ...request, status: 'cancelled' };
}
