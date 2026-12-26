'use server';

import { formActions } from '@ark-prudent/portal-kit/actions';
import { PORTAL } from '../lib/portal';

// The changes an investee makes: its own contact details, and its one response to each
// recommendation. Next checks each call's Origin.
const kit = formActions(PORTAL);

export async function updateContact(form: FormData) {
  return kit.updateContact(form);
}

export async function respondToRecommendation(form: FormData) {
  return kit.respondToRecommendation(form);
}
