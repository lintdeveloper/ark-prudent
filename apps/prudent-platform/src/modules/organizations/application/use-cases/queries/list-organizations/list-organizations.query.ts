import type { ActorContext } from '@ark-prudent/auth';
import type { OrganizationProfile } from '@ark-prudent/contracts';

export class ListOrganizationsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly filter: {
      type?: OrganizationProfile['type'];
      status?: OrganizationProfile['status'];
    } = {},
  ) {}
}
