import {
  Button,
  Card,
  IdChip,
  PageHeading,
  RecordHeader,
  StatusPill,
  SummaryList,
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { CopyButton, PageCrumb } from '../client/index.js';
import type { PortalId } from '../lib/portals.js';
import { roleLabel } from '../lib/roles.js';
import { requireMember } from '../server/member.js';
import { formatDate, type SearchParams } from '../views/format.js';
import { ActionMessages, Ref } from '../views/primitives.js';
import type { IdParams, PortalActions } from './shared.js';

export async function OrganizationsScreen() {
  const { data } = await requireMember('admin');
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
      <PageHeading title="Organisations" />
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
          <Card title="People" count={people.length} padded={false}>
            <ul className="flex flex-col divide-y divide-surface-faint">
              {people.map((p) => (
                <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5">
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
