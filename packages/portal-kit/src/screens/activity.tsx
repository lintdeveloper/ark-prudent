import { ListPanel, PageHeading } from '@ark-prudent/ui';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { one, type SearchParams } from '../views/format.js';
import { ActivityList } from '../views/lists.js';
import { Pager, paginate } from '../views/paging.js';
import { ListCount } from './shared.js';

/** Everything that happened on the transactions this person can see, latest first, a page at a time. */
export async function ActivityScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams?: SearchParams;
}) {
  const q = searchParams ? await searchParams : {};
  const { data } = await requireMember(portal);
  const items = await data.activity({ limit: Number.POSITIVE_INFINITY });
  const paged = paginate(items, one(q.page));
  return (
    <>
      <PageHeading title="Activity" />
      <ListPanel label="Activity" toolbar={<ListCount n={items.length} word="event" />}>
        <ActivityList items={paged.items} />
        <Pager base="/activity" paged={paged} />
      </ListPanel>
    </>
  );
}
