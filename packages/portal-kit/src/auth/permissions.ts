import type { Viewer } from '../data/types.js';

/**
 * Who may do what: ONE table, read by the screens to decide what to OFFER.
 *
 * It mirrors the API's guards, which are the authority (apps/prudent-platform, organizations/domain/
 * membership.ts and each command handler). The API refuses regardless of what a screen offers;
 * this table only keeps the portal from offering a button that would be refused. When the API
 * changes a guard, change the row here, and the permissions spec says which rows are expected.
 */

export const PRUDENT_STAFF = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'] as const;
/** Prepares the work: drafts and submits reports, records repayments and recommendations. */
export const PRUDENT_OPERATORS = ['prudent_admin', 'prudent_analyst'] as const;
/** Runs the platform's scheduled work on demand (the alert rules). */
export const PRUDENT_ADMINS = ['prudent_admin'] as const;
/** Checks the work: publishes or returns a submitted report (and never their own: maker-checker). */
export const PRUDENT_REVIEWERS = ['prudent_admin', 'prudent_verifier'] as const;

export type Permission =
  | 'draftReport'
  | 'editReport'
  | 'attachEvidence'
  | 'amendReport'
  | 'submitReport'
  | 'publishReport'
  | 'returnReport'
  | 'acknowledgeAlert'
  | 'resolveAlert'
  | 'recordRepayment'
  | 'addRecommendation'
  | 'completeRecommendation'
  | 'withdrawRecommendation'
  | 'raiseAlert'
  | 'runAlertRules'
  | 'setMilestone'
  | 'changeMilestone'
  | 'openTransaction'
  | 'amendTransaction'
  | 'closeTransaction'
  | 'reverseRepayment'
  | 'recordOrganization'
  | 'organizationStatus'
  | 'manageInvitations'
  | 'manageMembers'
  | 'readAudit';

const ROLES: Record<Permission, readonly string[]> = {
  draftReport: PRUDENT_OPERATORS, // draft-report.handler: requirePrudentOperator
  editReport: PRUDENT_OPERATORS, // update-report.handler: requirePrudentOperator (findings too)
  attachEvidence: PRUDENT_OPERATORS, // attach-evidence.handler: requirePrudentOperator
  amendReport: PRUDENT_OPERATORS, // draft-report.handler with supersedesReportId: same guard
  submitReport: PRUDENT_OPERATORS, // submit-report.handler: requirePrudentOperator
  publishReport: PRUDENT_REVIEWERS, // publish-report.handler: requirePrudentReviewer
  returnReport: PRUDENT_REVIEWERS, // return-report.handler: requirePrudentReviewer
  acknowledgeAlert: PRUDENT_STAFF, // acknowledge-alert.handler: requirePrudentStaff
  resolveAlert: PRUDENT_STAFF, // resolve-alert.handler: requirePrudentStaff
  recordRepayment: PRUDENT_OPERATORS, // record-repayment.handler: requirePrudentOperator
  addRecommendation: PRUDENT_OPERATORS, // record-recommendation.handler: requirePrudentOperator
  completeRecommendation: PRUDENT_OPERATORS, // complete-recommendation.handler: requirePrudentOperator
  withdrawRecommendation: PRUDENT_OPERATORS, // withdraw-recommendation.handler: requirePrudentOperator
  raiseAlert: PRUDENT_OPERATORS, // raise-alert.handler: requirePrudentOperator
  runAlertRules: PRUDENT_ADMINS, // evaluate-alert-rules.handler: requirePrudentAdmin
  setMilestone: PRUDENT_OPERATORS, // set-milestone.handler: requirePrudentOperator
  changeMilestone: PRUDENT_OPERATORS, // revise-, achieve- and cancel-milestone handlers: requirePrudentOperator
  openTransaction: PRUDENT_OPERATORS, // open-transaction.handler: requirePrudentOperator
  amendTransaction: PRUDENT_OPERATORS, // amend-transaction.handler: requirePrudentOperator
  closeTransaction: PRUDENT_ADMINS, // close-transaction.handler: requirePrudentAdmin
  reverseRepayment: PRUDENT_ADMINS, // reverse-repayment.handler: requirePrudentAdmin
  recordOrganization: PRUDENT_OPERATORS, // create-, update- and verify-organization handlers: requirePrudentOperator
  organizationStatus: PRUDENT_ADMINS, // suspend-, reactivate-, archive-organization handlers: requirePrudentAdmin
  manageInvitations: PRUDENT_ADMINS, // invitations.controller: @RequireRoles('prudent_admin') on list, create, resend, revoke
  manageMembers: PRUDENT_ADMINS, // change-membership handler (role and status): requirePrudentAdmin
  readAudit: PRUDENT_ADMINS, // activity.controller: @RequireRoles('prudent_admin') on GET /v1/audit and /audit/verify
};

/** Whether this person's role may do this at all. Record-level rules (state, maker-checker) are separate. */
export function can(viewer: Pick<Viewer, 'type' | 'role'>, permission: Permission): boolean {
  return viewer.type === 'prudent' && ROLES[permission].includes(viewer.role);
}

/** Maker-checker: nobody verifies a report they worked on. Matched by user id, as the API does. */
export function workedOn(
  report: { contributors: ReadonlyArray<{ id: string }> },
  viewer: Pick<Viewer, 'userId'>,
): boolean {
  return report.contributors.some((c) => c.id === viewer.userId);
}

/**
 * The investee answers a recommendation once while it is open (respond-to-recommendation.handler:
 * requireInvestee; the aggregate refuses a second answer or a closed one).
 */
export function canRespond(viewer: Pick<Viewer, 'type'>, r: { status: string; response: unknown }): boolean {
  return viewer.type === 'investee' && r.status === 'open' && r.response === null;
}
