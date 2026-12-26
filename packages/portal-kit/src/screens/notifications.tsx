import { Button, Card, PageHeading, StatusPill } from '@ark-prudent/ui';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import type { SearchParams } from '../views/format.js';
import { ActionMessages } from '../views/primitives.js';
import type { PortalActions } from './shared.js';

/**
 * The signed-in person's own email preferences (ADR-041), reached from the account menu on every
 * portal. Off until they turn it on; nobody else can turn it on for them.
 */
export async function NotificationsScreen({
  portal,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const { data } = await requireMember(portal);
  const { alertEmails } = await data.notificationPreferences();
  return (
    <>
      <PageHeading
        title="Notifications"
        description="What reaches you by email. Each choice is yours alone, and off until you turn it on."
      />
      <ActionMessages searchParams={searchParams} />
      <Card title="Risk alerts by email">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <StatusPill tone={alertEmails ? 'success' : 'neutral'} icon={false}>
              {alertEmails ? 'On' : 'Off'}
            </StatusPill>
            <p className="text-body-sm-normal text-surface-subtle">
              An email each time a risk alert is raised on a transaction you can see. It names the transaction
              and the alert’s severity, and links to the alert here; the details stay behind your sign-in.
            </p>
          </div>
          {actions.updateNotifications ? (
            <form action={actions.updateNotifications}>
              <input type="hidden" name="back" value="/notifications" />
              <input type="hidden" name="alertEmails" value={alertEmails ? 'off' : 'on'} />
              <Button type="submit" variant={alertEmails ? 'secondary' : 'primary'}>
                {alertEmails ? 'Turn off alert emails' : 'Turn on alert emails'}
              </Button>
            </form>
          ) : null}
        </div>
      </Card>
    </>
  );
}
