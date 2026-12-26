'use server';

import { formActions } from '@ark-prudent/portal-kit/actions';
import { PORTAL } from '../lib/portal';

// The only change an investee makes: its own contact details. Next checks each call's Origin.
const kit = formActions(PORTAL);

export async function updateContact(form: FormData) {
  return kit.updateContact(form);
}
