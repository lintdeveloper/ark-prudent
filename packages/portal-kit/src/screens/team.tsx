import {
  Button,
  Card,
  EmptyState,
  PageHeading,
  SelectField,
  StatusPill,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { can } from '../auth/permissions.js';
import type { OrganizationType } from '@ark-prudent/contracts';
import type { InvitationView, PersonView, Viewer } from '../data/types.js';
import { roleLabel } from '../lib/roles.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { ActionMessages } from '../views/primitives.js';
import { Filters, type ActionFn, type PortalActions } from './shared.js';

/** The roles an organisation of each type can hold: Prudent has three, the others one each (ADR-023). */
export const ROLES_FOR: Record<OrganizationType, readonly string[]> = {
  prudent: ['prudent_admin', 'prudent_analyst', 'prudent_verifier'],
  investor: ['investor'],
  investee: ['investee'],
};

const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The status changes a membership in this status can take; ended is final (ADR-032). */
export function memberMoves(status: PersonView['status']): ('suspend' | 'reactivate' | 'end')[] {
  if (status === 'active') return ['suspend', 'end'];
  if (status === 'suspended') return ['reactivate', 'end'];
  return [];
}

const MOVE_LABEL = { suspend: 'Suspend', reactivate: 'Reactivate', end: 'End the membership' } as const;

/** An administrator's controls on one member. Never on their own membership: the API refuses that. */
function MemberActions({
  person,
  type,
  back,
  actions,
}: {
  person: PersonView;
  type: OrganizationType;
  back: string;
  actions: PortalActions;
}) {
  const moves = memberMoves(person.status);
  const roles = ROLES_FOR[type].filter((r) => r !== person.role);
  if (moves.length === 0) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer text-label-sm-medium text-brand-bold">Change</summary>
      <div className="mt-3 flex flex-col gap-4">
        {roles.length > 0 && person.status === 'active' && actions.changeRole ? (
          <form action={actions.changeRole} className="flex flex-col gap-3">
            <input type="hidden" name="membershipId" value={person.membershipId} />
            <input type="hidden" name="back" value={back} />
            <SelectField
              label="New role"
              name="role"
              required
              options={roles.map((r) => ({ value: r, label: capital(roleLabel(r)) }))}
            />
            <TextAreaField label="Why" name="reason" rows={2} required maxLength={1000} />
            <div>
              <Button type="submit" variant="secondary">
                Change the role
              </Button>
            </div>
          </form>
        ) : null}
        {actions.setMembershipStatus ? (
          <form action={actions.setMembershipStatus} className="flex flex-col gap-3">
            <input type="hidden" name="membershipId" value={person.membershipId} />
            <input type="hidden" name="back" value={back} />
            <SelectField
              label="Status"
              name="to"
              required
              options={moves.map((m) => ({ value: m, label: MOVE_LABEL[m] }))}
              hint="Suspending or ending signs them out everywhere. Ended is final."
            />
            <TextAreaField label="Why" name="reason" rows={2} required maxLength={1000} />
            <div>
              <Button type="submit" variant="secondary">
                Save
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </details>
  );
}

/** An organisation's people, with an administrator's controls on everyone but themselves. */
export function PeopleList({
  people,
  type,
  viewer,
  back,
  actions,
}: {
  people: PersonView[];
  type: OrganizationType;
  viewer: Viewer;
  back: string;
  actions: PortalActions;
}) {
  if (people.length === 0)
    return <EmptyState title="Nobody yet" description="Invite someone to give them access." />;
  const manage = can(viewer, 'manageMembers');
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {people.map((p) => (
        <li key={p.membershipId} className="flex flex-col gap-3 px-5 py-3.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
            <span className="flex min-w-0 flex-col">
              <span className="text-label-base-medium text-surface-bold">
                {p.name}
                {p.id === viewer.userId ? <span className="text-surface-subtle"> (you)</span> : null}
              </span>
              <span className="truncate text-body-sm-normal text-surface-subtle">
                {p.email} · {roleLabel(p.role)}
                {p.status !== 'active' && p.statusReason ? ` · ${p.statusReason}` : ''}
              </span>
            </span>
            <StatusPill
              tone={p.status === 'active' ? 'success' : p.status === 'suspended' ? 'warning' : 'neutral'}
            >
              {capital(p.status)}
            </StatusPill>
          </div>
          {manage && p.id !== viewer.userId ? (
            <MemberActions person={p} type={type} back={back} actions={actions} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Invite a person to one organisation, in a role that organisation can hold. */
export function InviteForm({
  organization,
  back,
  action,
}: {
  organization: { id: string; name: string; type: OrganizationType };
  back: string;
  action: ActionFn;
}) {
  const roles = ROLES_FOR[organization.type];
  return (
    <form action={action} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <input type="hidden" name="organizationId" value={organization.id} />
      <input type="hidden" name="back" value={back} />
      <TextField label="Name" name="name" required maxLength={120} />
      <TextField label="Email" name="email" type="email" required maxLength={254} />
      {roles.length > 1 ? (
        <SelectField
          label="Role"
          name="role"
          required
          defaultValue="prudent_analyst"
          options={roles.map((r) => ({ value: r, label: capital(roleLabel(r)) }))}
        />
      ) : (
        <input type="hidden" name="role" value={roles[0]} />
      )}
      <p className="text-body-sm-normal text-surface-subtle sm:col-span-2">
        They get an email with a link to set a password and join {organization.name}. The link works for 72
        hours.
      </p>
      <div className="sm:col-span-2">
        <Button type="submit">Send the invitation</Button>
      </div>
    </form>
  );
}

const INVITATION_TONE = {
  pending: 'info',
  accepted: 'success',
  revoked: 'neutral',
  expired: 'warning',
} as const;

/** Invitations, with resend (a new link; it revives an expired one) and revoke while not yet accepted. */
export function InvitationList({
  items,
  back,
  actions,
  showOrganization = true,
}: {
  items: InvitationView[];
  back: string;
  actions: PortalActions;
  showOrganization?: boolean;
}) {
  if (items.length === 0) return <EmptyState title="No invitations" />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((i) => {
        const open = i.status === 'pending' || i.status === 'expired';
        return (
          <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5">
            <span className="flex min-w-0 flex-col">
              <span className="text-label-base-medium text-surface-bold">
                {i.name} <span className="font-normal text-surface-subtle">· {i.email}</span>
              </span>
              <span className="truncate text-body-sm-normal text-surface-subtle">
                {capital(roleLabel(i.role))}
                {showOrganization ? ` at ${i.organization.name}` : ''} · sent {formatDate(i.sentOn)} by{' '}
                {i.invitedBy}
                {i.status === 'pending' ? ` · expires ${formatDate(i.expiresOn)}` : ''}
              </span>
            </span>
            <span className="flex items-center gap-3">
              {open && actions.resendInvitation ? (
                <form action={actions.resendInvitation}>
                  <input type="hidden" name="id" value={i.id} />
                  <input type="hidden" name="back" value={back} />
                  <Button type="submit" variant="secondary" size="sm">
                    Resend
                  </Button>
                </form>
              ) : null}
              {open && actions.revokeInvitation ? (
                <form action={actions.revokeInvitation}>
                  <input type="hidden" name="id" value={i.id} />
                  <input type="hidden" name="back" value={back} />
                  <Button type="submit" variant="secondary" size="sm">
                    Revoke
                  </Button>
                </form>
              ) : null}
              <StatusPill tone={INVITATION_TONE[i.status]}>{capital(i.status)}</StatusPill>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const INVITATION_FILTERS = ['pending', 'expired', 'accepted', 'revoked'] as const;

/**
 * Prudent's own team, and every invitation (ADR-018). Staff see the team; an administrator also
 * invites, manages members and works the invitations.
 */
export async function TeamScreen({
  searchParams,
  actions,
}: {
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember('admin');
  const prudent = (await data.organizations({ type: 'prudent' }))[0];
  const people = prudent ? await data.people(prudent.id) : [];
  const admin = can(viewer, 'manageInvitations');
  const asked = one(q.status);
  const status = (INVITATION_FILTERS as readonly string[]).includes(asked ?? '')
    ? (asked as InvitationView['status'])
    : undefined;
  const all = admin ? await data.invitations() : [];
  const shown = status ? all.filter((i) => i.status === status) : all;
  const back = status ? `/team?status=${status}` : '/team';
  return (
    <>
      <PageHeading title="Team" description="Prudent's own people, and every invitation to the portals." />
      <ActionMessages searchParams={searchParams} />
      <div className="flex flex-col gap-6">
        <Card title="Prudent team" count={people.length} padded={false}>
          {prudent ? (
            <PeopleList people={people} type="prudent" viewer={viewer} back={back} actions={actions} />
          ) : null}
        </Card>
        {admin && prudent && actions.invite ? (
          <Card title="Invite someone to Prudent">
            <InviteForm organization={prudent} back={back} action={actions.invite} />
          </Card>
        ) : null}
        {admin ? (
          <Card
            title="Invitations"
            count={shown.length}
            padded={false}
            actions={
              <Filters
                base="/team"
                current={status}
                items={[
                  { label: 'All', count: all.length },
                  ...INVITATION_FILTERS.map((s) => ({
                    value: s,
                    label: capital(s),
                    count: all.filter((i) => i.status === s).length,
                  })),
                ]}
              />
            }
          >
            <InvitationList items={shown} back={back} actions={actions} />
          </Card>
        ) : (
          <p className="text-body-sm-normal text-surface-subtle">
            A Prudent administrator invites people and manages memberships.
          </p>
        )}
      </div>
    </>
  );
}
