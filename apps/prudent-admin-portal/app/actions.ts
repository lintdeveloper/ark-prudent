'use server';

import { formActions } from '@ark-prudent/portal-kit/actions';
import { PORTAL } from '../lib/portal';

// Every change Prudent staff make from this portal. Next checks each call's Origin; the data layer
// refuses anything the person's role may not do, with the API's own error codes.
const kit = formActions(PORTAL);

export async function submitReport(form: FormData) {
  return kit.submitReport(form);
}

export async function returnReport(form: FormData) {
  return kit.returnReport(form);
}

export async function publishReport(form: FormData) {
  return kit.publishReport(form);
}

export async function createReport(form: FormData) {
  return kit.createReport(form);
}

export async function acknowledgeAlert(form: FormData) {
  return kit.acknowledgeAlert(form);
}

export async function resolveAlert(form: FormData) {
  return kit.resolveAlert(form);
}

export async function recordRepayment(form: FormData) {
  return kit.recordRepayment(form);
}

export async function addRecommendation(form: FormData) {
  return kit.addRecommendation(form);
}

export async function completeRecommendation(form: FormData) {
  return kit.completeRecommendation(form);
}

export async function updateReport(form: FormData) {
  return kit.updateReport(form);
}

export async function amendReport(form: FormData) {
  return kit.amendReport(form);
}

export async function addFinding(form: FormData) {
  return kit.addFinding(form);
}

export async function removeFinding(form: FormData) {
  return kit.removeFinding(form);
}

export async function attachEvidence(form: FormData) {
  return kit.attachEvidence(form);
}

export async function raiseAlert(form: FormData) {
  return kit.raiseAlert(form);
}

export async function runAlertRules(form: FormData) {
  return kit.runAlertRules(form);
}

export async function withdrawRecommendation(form: FormData) {
  return kit.withdrawRecommendation(form);
}

export async function setMilestone(form: FormData) {
  return kit.setMilestone(form);
}

export async function reviseMilestone(form: FormData) {
  return kit.reviseMilestone(form);
}

export async function confirmMilestone(form: FormData) {
  return kit.confirmMilestone(form);
}

export async function cancelMilestone(form: FormData) {
  return kit.cancelMilestone(form);
}

export async function createTransaction(form: FormData) {
  return kit.createTransaction(form);
}

export async function amendTransaction(form: FormData) {
  return kit.amendTransaction(form);
}

export async function closeTransaction(form: FormData) {
  return kit.closeTransaction(form);
}

export async function reverseRepayment(form: FormData) {
  return kit.reverseRepayment(form);
}

export async function createOrganization(form: FormData) {
  return kit.createOrganization(form);
}

export async function updateOrganization(form: FormData) {
  return kit.updateOrganization(form);
}

export async function verifyOrganization(form: FormData) {
  return kit.verifyOrganization(form);
}

export async function setOrganizationStatus(form: FormData) {
  return kit.setOrganizationStatus(form);
}

export async function invite(form: FormData) {
  return kit.invite(form);
}

export async function resendInvitation(form: FormData) {
  return kit.resendInvitation(form);
}

export async function revokeInvitation(form: FormData) {
  return kit.revokeInvitation(form);
}

export async function changeRole(form: FormData) {
  return kit.changeRole(form);
}

export async function setMembershipStatus(form: FormData) {
  return kit.setMembershipStatus(form);
}

/** The signed-in person's own alert emails (ADR-041), from the account menu's Notifications page. */
export async function updateNotifications(form: FormData) {
  return kit.updateNotifications(form);
}
