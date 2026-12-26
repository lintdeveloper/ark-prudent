import { Card, EmptyState, PageHeading } from '@ark-prudent/ui';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { MilestoneList } from '../views/lists.js';

export async function MilestonesScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const items = await data.milestones();
  const groups = [
    { title: 'Late', items: items.filter((m) => m.status === 'overdue') },
    { title: 'Coming up', items: items.filter((m) => m.status === 'upcoming') },
    { title: 'Achieved', items: items.filter((m) => m.status === 'achieved') },
  ].filter((g) => g.items.length > 0);
  return (
    <>
      <PageHeading
        title="Milestones"
        description="Progress counts only verified facts: published reports and recorded repayments."
      />
      {groups.length === 0 ? (
        <Card>
          <EmptyState title="No milestones" />
        </Card>
      ) : (
        groups.map((g) => (
          <Card key={g.title} title={g.title} count={g.items.length} padded={false}>
            <MilestoneList items={g.items} />
          </Card>
        ))
      )}
    </>
  );
}
