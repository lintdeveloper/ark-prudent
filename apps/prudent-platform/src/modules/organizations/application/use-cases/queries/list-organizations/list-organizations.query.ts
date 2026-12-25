import type { ActorContext } from '@ark-prudent/auth';

export class ListOrganizationsQuery {
  constructor(public readonly actor: ActorContext) {}
}
