import { ButtonLink, Card, EmptyState, PageHeading } from '@ark-prudent/ui';

/**
 * What every portal shows for a page or record it will not show: one that does not exist, and one
 * that exists but is not this member's to see. The two read the SAME on purpose. Saying "forbidden"
 * for the second would confirm the record exists, so a guessed address could map another party's
 * deals. The API answers 404 for the same reason (ADR-023), and ADR-018 has the page follow it.
 */
export function NotFoundScreen() {
  return (
    <>
      <PageHeading title="Not found" />
      <Card>
        <EmptyState
          title="We couldn't find that page"
          description="It may not exist, or it isn't shared with you. Check the address, or go back to your dashboard."
          action={<ButtonLink href="/">Back to the dashboard</ButtonLink>}
        />
      </Card>
    </>
  );
}
