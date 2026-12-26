import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  IconPlus,
  IdChip,
  PageHeading,
  RecordHeader,
  SelectField,
  StatusPill,
  SummaryList,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { can } from '../auth/permissions.js';
import type { OrganizationView, Viewer } from '../data/types.js';
import { notFound } from 'next/navigation.js';
import { CopyButton, PageCrumb } from '../client/index.js';
import type { PortalId } from '../lib/portals.js';
import { roleLabel } from '../lib/roles.js';
import { requireMember } from '../server/member.js';
import { formatDate, type SearchParams } from '../views/format.js';
import { ActionMessages, Ref } from '../views/primitives.js';
import type { ActionFn, IdParams, PortalActions } from './shared.js';
import { InvitationList, InviteForm, PeopleList } from './team.js';

export async function OrganizationsScreen() {
  const { data, viewer } = await requireMember('admin');
  const orgs = (await data.organizations()).filter((o) => o.type !== 'prudent');
  const group = (type: 'investor' | 'investee', title: string) => {
    const list = orgs.filter((o) => o.type === type);
    return (
      <Card title={title} count={list.length} padded={false}>
        <ul className="flex flex-col divide-y divide-surface-faint">
          {list.map((o) => (
            <li key={o.id}>
              <a
                href={`/organizations/${o.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 outline-none hover:bg-surface-flat-hover focus-visible:bg-surface-flat-hover"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-label-base-medium text-surface-bold">{o.name}</span>
                  <span className="truncate text-body-sm-normal text-surface-subtle">
                    {o.cacNumber ? <Ref className="text-surface-subtle">{o.cacNumber}</Ref> : 'No CAC number'}{' '}
                    · {o.contact.address}
                  </span>
                </span>
                <span className="flex items-center gap-4">
                  {o.status !== 'active' ? (
                    <StatusPill tone="negative">{o.status[0]!.toUpperCase() + o.status.slice(1)}</StatusPill>
                  ) : null}
                  {o.verified ? (
                    <StatusPill tone="success">Verified</StatusPill>
                  ) : (
                    <StatusPill tone="warning">Not verified</StatusPill>
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </Card>
    );
  };
  return (
    <>
      <PageHeading
        title="Organisations"
        actions={
          can(viewer, 'recordOrganization') ? (
            <ButtonLink href="/organizations/new">
              <IconPlus size={16} />
              Record an organisation
            </ButtonLink>
          ) : undefined
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {group('investor', 'Investors')}
        {group('investee', 'Investees')}
      </div>
    </>
  );
}

export async function OrganizationScreen({
  portal,
  params,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  params?: IdParams;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const { data, viewer } = await requireMember(portal);
  const id = params ? (await params).id : viewer.organizationId;
  const org = await data.organization(id);
  if (!org) notFound();
  const people = await data.people(org.id);
  const own = org.id === viewer.organizationId;
  const admin = portal === 'admin';
  const invitations =
    admin && can(viewer, 'manageInvitations')
      ? (await data.invitations()).filter((i) => i.organization.id === org.id && i.status !== 'accepted')
      : [];
  const back = `/organizations/${org.id}`;
  return (
    <>
      {portal === 'admin' ? <PageCrumb label={org.name} /> : null}
      <RecordHeader
        chips={
          <>
            {org.cacNumber ? (
              <IdChip
                label="CAC"
                value={org.cacNumber}
                action={<CopyButton value={org.cacNumber} label="Copy CAC number" />}
              />
            ) : null}
            <StatusPill tone="neutral" icon={false}>
              {org.type === 'investee' ? 'Investee' : 'Investor'}
            </StatusPill>
            {org.verified ? (
              <StatusPill tone="success">Verified with CAC</StatusPill>
            ) : (
              <StatusPill tone="warning">Not verified</StatusPill>
            )}
          </>
        }
        title={org.name}
        meta={org.contact.address}
        actions={
          admin && can(viewer, 'recordOrganization') && org.status !== 'archived' ? (
            <ButtonLink href={`/organizations/${org.id}/edit`} variant="secondary">
              Edit profile
            </ButtonLink>
          ) : undefined
        }
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          <Card title="Contact details">
            {own && actions.updateContact ? (
              <form action={actions.updateContact} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <input type="hidden" name="back" value="/organization" />
                <TextField
                  label="Email"
                  name="email"
                  type="email"
                  defaultValue={org.contact.email}
                  required
                />
                <TextField label="Phone" name="phone" defaultValue={org.contact.phone} required />
                <p className="text-body-sm-normal text-surface-subtle sm:col-span-2">
                  Address: {org.contact.address || 'not recorded'}. Prudent changes a registered address, with
                  a reason; ask your Prudent contact.
                </p>
                <div className="sm:col-span-2">
                  <Button type="submit">Save contact details</Button>
                </div>
              </form>
            ) : (
              <SummaryList
                columns={2}
                items={[
                  { label: 'Email', value: org.contact.email },
                  { label: 'Phone', value: org.contact.phone },
                  { label: 'Address', value: org.contact.address },
                ]}
              />
            )}
          </Card>
          {admin ? (
            <Card title="People" count={people.length} padded={false}>
              <PeopleList people={people} type={org.type} viewer={viewer} back={back} actions={actions} />
            </Card>
          ) : null}
          {admin && can(viewer, 'manageInvitations') && org.status === 'active' && actions.invite ? (
            <Card title={`Invite someone to ${org.name}`}>
              <InviteForm organization={org} back={back} action={actions.invite} />
            </Card>
          ) : null}
          {invitations.length > 0 ? (
            <Card title="Invitations" count={invitations.length} padded={false}>
              <InvitationList items={invitations} back={back} actions={actions} showOrganization={false} />
            </Card>
          ) : null}
          {admin ? null : (
            <Card title="People" count={people.length} padded={false}>
              <ul className="flex flex-col divide-y divide-surface-faint">
                {people.map((p) => (
                  <li
                    key={p.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="text-label-base-medium text-surface-bold">{p.name}</span>
                      <span className="truncate text-body-sm-normal text-surface-subtle">
                        {p.email} · {roleLabel(p.role)}
                      </span>
                    </span>
                    {p.status === 'active' ? (
                      <StatusPill tone="success">Active</StatusPill>
                    ) : (
                      <StatusPill tone="warning">{p.status[0]!.toUpperCase() + p.status.slice(1)}</StatusPill>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <aside className="flex flex-col gap-3">
          <Card title="Registration">
            <SummaryList
              columns={1}
              items={[
                { label: 'CAC number', value: org.cacNumber ? <Ref>{org.cacNumber}</Ref> : '—' },
                {
                  label: 'Checked against the register',
                  value: org.verified ? `${formatDate(org.verified.on)}, ${org.verified.by}` : 'Not yet',
                },
              ]}
            />
          </Card>
          {admin ? <ProfileCard org={org} /> : null}
          {admin ? <StatusCard org={org} viewer={viewer} back={back} actions={actions} /> : null}
          {own ? (
            <p className="px-1 text-label-xs-normal text-surface-subtle">
              Legal details are changed by Prudent. Contact details are yours to keep current.
            </p>
          ) : null}
        </aside>
      </div>
    </>
  );
}

/** What Prudent records beyond the contact details (ADR-031). */
function ProfileCard({ org }: { org: OrganizationView }) {
  const p = org.profile;
  return (
    <Card title="Profile">
      <SummaryList
        columns={1}
        items={[
          { label: 'Trading as', value: p.tradingName ?? '—' },
          { label: 'Country', value: p.country },
          { label: 'Tax ID', value: p.taxId ?? '—' },
          { label: 'Contact', value: p.contactName ?? '—' },
          ...(org.type === 'investee'
            ? [{ label: 'Commodities', value: p.commodities.length ? p.commodities.join(', ') : '—' }]
            : []),
        ]}
      />
    </Card>
  );
}

const STATUS_MOVES = {
  active: ['suspend', 'archive'],
  suspended: ['reactivate', 'archive'],
  archived: [],
} as const;
const STATUS_LABEL = { suspend: 'Suspend', reactivate: 'Reactivate', archive: 'Archive (final)' } as const;

/** Verify against the register (analyst or administrator); suspend, reactivate, archive (administrator). */
function StatusCard({
  org,
  viewer,
  back,
  actions,
}: {
  org: OrganizationView;
  viewer: Viewer;
  back: string;
  actions: PortalActions;
}) {
  const verify = org.status !== 'archived' && can(viewer, 'recordOrganization') && actions.verifyOrganization;
  // Prudent's own organisation always stays active (organization.aggregate.ts).
  const moves = org.type === 'prudent' ? [] : STATUS_MOVES[org.status];
  const status = moves.length > 0 && can(viewer, 'organizationStatus') && actions.setOrganizationStatus;
  if (!verify && !status) return null;
  return (
    <Card title="Status">
      <div className="flex flex-col gap-5">
        {org.status !== 'active' ? (
          <StatusPill tone="negative">{org.status[0]!.toUpperCase() + org.status.slice(1)}</StatusPill>
        ) : null}
        {verify ? (
          <VerifyForm
            id={org.id}
            back={back}
            again={org.verified !== null}
            action={actions.verifyOrganization!}
          />
        ) : null}
        {status ? (
          <form action={actions.setOrganizationStatus} className="flex flex-col gap-3">
            <input type="hidden" name="id" value={org.id} />
            <input type="hidden" name="back" value={back} />
            <SelectField
              label="Change status"
              name="to"
              required
              options={moves.map((m) => ({ value: m, label: STATUS_LABEL[m] }))}
              hint="Suspended: no new transactions and its members are refused. Archived: read-only for good, once nothing it is party to is owed."
            />
            <TextAreaField label="Why" name="reason" rows={2} required maxLength={1000} />
            <div>
              <Button type="submit" variant="secondary">
                Save status
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </Card>
  );
}

function VerifyForm({
  id,
  back,
  again,
  action,
}: {
  id: string;
  back: string;
  again: boolean;
  action: ActionFn;
}) {
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="back" value={back} />
      <TextField
        label={again ? 'Checked again: reference' : 'Checked against the register: reference'}
        name="reference"
        hint="Where the check is filed: a CAC search receipt, a provider reference or a file note."
        required
        maxLength={120}
      />
      <div>
        <Button type="submit" variant="secondary">
          Record the check
        </Button>
      </div>
    </form>
  );
}

const REGISTRATION_OPTIONS = [
  { value: 'RC', label: 'RC — company' },
  { value: 'BN', label: 'BN — business name' },
  { value: 'IT', label: 'IT — incorporated trustees' },
  { value: 'LLP', label: 'LLP' },
  { value: 'LP', label: 'LP' },
];

/** The profile fields, shared by the new and edit forms. */
function ProfileFields({ org, type }: { org?: OrganizationView; type?: OrganizationView['type'] }) {
  const p = org?.profile;
  const investee = (org?.type ?? type) === 'investee';
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="Legal name" name="name" defaultValue={org?.name} required maxLength={200} />
        <TextField
          label="Trading name (optional)"
          name="tradingName"
          defaultValue={p?.tradingName ?? ''}
          maxLength={200}
        />
        <SelectField
          label="CAC registration type"
          name="registrationType"
          defaultValue={p?.registration?.type ?? ''}
          placeholder="None"
          options={REGISTRATION_OPTIONS}
          hint="Required, with the number, for a Nigerian investee."
        />
        <TextField
          label="CAC registration number"
          name="registrationNumber"
          defaultValue={p?.registration?.number ?? ''}
          inputMode="numeric"
          placeholder="1234567"
        />
        <TextField label="Tax ID (optional)" name="taxId" defaultValue={p?.taxId ?? ''} maxLength={40} />
        <TextField
          label="Contact person (optional)"
          name="contactName"
          defaultValue={p?.contactName ?? ''}
          maxLength={160}
        />
        <TextField
          label="Email (optional)"
          name="email"
          type="email"
          defaultValue={org?.contact.email ?? ''}
          maxLength={254}
        />
        <TextField label="Phone (optional)" name="phone" defaultValue={org?.contact.phone ?? ''} />
      </div>
      <TextAreaField
        label="Registered address (optional)"
        name="address"
        rows={2}
        defaultValue={org?.contact.address ?? ''}
        maxLength={500}
      />
      {investee || !org ? (
        <TextField
          label="Commodities traded (investees)"
          name="commodities"
          defaultValue={p?.commodities.join(', ') ?? ''}
          placeholder="Maize, soybeans"
          hint="Separated by commas."
        />
      ) : null}
    </>
  );
}

function NotYours() {
  return (
    <Card>
      <EmptyState
        title="Your role cannot change organisations"
        description="An analyst or administrator records and edits organisations."
      />
    </Card>
  );
}

export async function NewOrganizationScreen({
  searchParams,
  actions,
}: {
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { viewer } = await requireMember('admin');
  return (
    <>
      <PageCrumb label="Record an organisation" />
      <PageHeading
        title="Record an organisation"
        description="An investor or investee as it is in law. Check it against the register afterwards, then invite its people."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'recordOrganization') || !actions.createOrganization ? (
        <NotYours />
      ) : (
        <Card>
          <form action={actions.createOrganization} className="flex flex-col gap-5">
            <input type="hidden" name="back" value="/organizations/new" />
            <SelectField
              label="Kind"
              name="type"
              required
              placeholder="Investor or investee"
              options={[
                { value: 'investee', label: 'Investee: receives financing' },
                { value: 'investor', label: 'Investor: provides financing' },
              ]}
            />
            <ProfileFields />
            <label className="flex items-center gap-2 text-body-sm-normal">
              <input type="checkbox" name="confirmDuplicate" value="yes" />
              This is a different company from one with a similar name
            </label>
            <div className="flex gap-3">
              <Button type="submit">Record the organisation</Button>
              <ButtonLink href="/organizations" variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

export async function EditOrganizationScreen({
  params,
  searchParams,
  actions,
}: {
  params: IdParams;
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { id } = await params;
  const { data, viewer } = await requireMember('admin');
  const org = await data.organization(id);
  if (!org) notFound();
  const p = org.profile;
  const was: Record<string, string> = {
    type: org.type,
    name: org.name,
    tradingName: p.tradingName ?? '',
    registrationType: p.registration?.type ?? '',
    registrationNumber: p.registration?.number ?? '',
    taxId: p.taxId ?? '',
    address: org.contact.address,
    contactName: p.contactName ?? '',
    email: org.contact.email,
    phone: org.contact.phone,
    commodities: p.commodities.join(', '),
  };
  return (
    <>
      <PageCrumb label={`Edit ${org.name}`} />
      <PageHeading
        title="Edit the profile"
        description="Each change is kept with its old value and your reason. A changed name, registration or country clears the verification."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'recordOrganization') || !actions.updateOrganization ? (
        <NotYours />
      ) : org.status === 'archived' ? (
        <Card>
          <EmptyState
            title="This organisation is archived"
            description="An archived organisation is read-only."
          />
        </Card>
      ) : (
        <Card>
          <form action={actions.updateOrganization} className="flex flex-col gap-5">
            <input type="hidden" name="id" value={org.id} />
            <input type="hidden" name="back" value={`/organizations/${org.id}/edit`} />
            {Object.entries(was).map(([k, v]) => (
              <input key={k} type="hidden" name={`was.${k}`} value={v} />
            ))}
            <ProfileFields org={org} />
            <TextAreaField label="Why it is changing" name="reason" rows={2} required maxLength={1000} />
            <div className="flex gap-3">
              <Button type="submit">Save the profile</Button>
              <ButtonLink href={`/organizations/${org.id}`} variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
