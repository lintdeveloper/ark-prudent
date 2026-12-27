'use server';

import { formActions } from '@ark-prudent/portal-kit/actions';
import { PORTAL } from '../lib/portal';

// An investor reads; the one thing it changes is its own person's email preferences (ADR-041).
// Next checks each call's Origin.
const kit = formActions(PORTAL);

/** The signed-in person's own alert emails, from the account menu's Notifications page. */
export async function updateNotifications(form: FormData) {
  return kit.updateNotifications(form);
}
