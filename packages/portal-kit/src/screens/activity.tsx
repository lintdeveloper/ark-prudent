import {
  ListPanel,
  PageHeading
} from '@ark-prudent/ui';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { ActivityList } from '../views/lists.js';
import { ListCount } from './shared.js';

export async function ActivityScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const items = await data.activity({ limit: 100 });
  return (
    <>
      <PageHeading title="Activity" />
      <ListPanel label="Activity" toolbar={<ListCount n={items.length} word="event" />}>
        <ActivityList items={items} />
      </ListPanel>
    </>
  );
}
