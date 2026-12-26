import {
  Button,
  IconPlus,
  ListPanel,
  PageHeading,
  SelectField,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { can, canRespond } from '../auth/permissions.js';
import type { RecommendationView, Viewer } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { one, type SearchParams } from '../views/format.js';
import { RecommendationList } from '../views/lists.js';
import { ActionMessages } from '../views/primitives.js';
import { pageHref, Pager, paginate } from '../views/paging.js';
import type { ActionFn, PortalActions } from './shared.js';
import { Filters } from './shared.js';

type Filter = 'open' | 'overdue' | 'done' | 'withdrawn';
const FILTERS: { value?: Filter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Done' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { label: 'All' },
];
const matches = (r: RecommendationView, f: Filter | undefined) =>
  f === undefined ? true : f === 'overdue' ? r.overdue : r.status === f;

/**
 * Every recommendation the person can see, across the book: Prudent's follow-up list, the investor's
 * view of what was asked, and the investee's to-do list, where it answers each one once.
 */
export async function RecommendationsScreen({
  portal,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember(portal);
  const all = await data.recommendations();
  // Open first: what is still to do is the reason to come here. "All" is ?status=all.
  const asked = one(q.status);
  const status = asked === 'all' ? undefined : (FILTERS.find((f) => f.value === asked)?.value ?? 'open');
  const items = all.filter((r) => matches(r, status));
  const paged = paginate(items, one(q.page));
  const back = pageHref('/recommendations', { status: asked }, paged.page);
  return (
    <>
      <PageHeading
        title="Recommendations"
        visible
        description={
          portal === 'investee'
            ? 'What Prudent’s monitoring asks of you. Respond once to each; Prudent confirms when it is done.'
            : portal === 'investor'
              ? 'What Prudent’s monitoring asked for on your transactions, and how each was closed.'
              : 'Every recommendation on the book. Confirm what was done, or withdraw what no longer stands.'
        }
      />
      <ActionMessages searchParams={searchParams} />
      <ListPanel
        label="Recommendations"
        toolbar={
          <Filters
            base="/recommendations"
            current={status ?? 'all'}
            items={FILTERS.map((f) => ({
              value: f.value ?? 'all',
              label: f.label,
              count: all.filter((r) => matches(r, f.value)).length,
            }))}
          />
        }
      >
        <RecommendationList
          items={paged.items}
          showTransaction
          empty={status === 'open' ? 'Nothing is open.' : 'None here.'}
          action={(r) => (
            <RecommendationActions r={r} portal={portal} viewer={viewer} actions={actions} back={back} />
          )}
        />
        <Pager base="/recommendations" query={{ status: asked }} paged={paged} />
      </ListPanel>
    </>
  );
}

/**
 * What this person may do to one open recommendation, and nothing the API would refuse: Prudent's
 * operators confirm it done or withdraw it; the investee responds, once.
 */
export function RecommendationActions({
  r,
  portal,
  viewer,
  actions,
  back,
}: {
  r: RecommendationView;
  portal: PortalId;
  viewer: Viewer;
  actions: PortalActions;
  back: string;
}) {
  const parts = [];
  if (portal === 'admin' && can(viewer, 'completeRecommendation') && actions.completeRecommendation)
    parts.push(
      <CompleteRecommendation key="done" id={r.id} back={back} action={actions.completeRecommendation} />,
    );
  if (portal === 'admin' && can(viewer, 'withdrawRecommendation') && actions.withdrawRecommendation)
    parts.push(
      <InlineForm
        key="withdraw"
        id={r.id}
        back={back}
        action={actions.withdrawRecommendation}
        summary="Withdraw"
        label="Why it no longer stands"
        name="reason"
        submit="Withdraw"
      />,
    );
  if (portal === 'investee' && canRespond(viewer, r) && actions.respondToRecommendation)
    parts.push(
      <InlineForm
        key="respond"
        id={r.id}
        back={back}
        action={actions.respondToRecommendation}
        summary="Respond"
        label="Your response (once)"
        name="response"
        submit="Send response"
        textarea
      />,
    );
  return parts.length ? <span className="flex flex-wrap items-start gap-4">{parts}</span> : null;
}

function InlineForm({
  id,
  back,
  action,
  summary,
  label,
  name,
  submit,
  textarea = false,
}: {
  id: string;
  back: string;
  action: ActionFn;
  summary: string;
  label: string;
  name: string;
  submit: string;
  textarea?: boolean;
}) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-label-xs-medium text-surface-bold underline underline-offset-4 hover:text-brand-bold">
        {summary}
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2 sm:min-w-80">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="back" value={back} />
        {textarea ? (
          <TextAreaField id={`${name}-${id}`} label={label} name={name} rows={3} required maxLength={2000} />
        ) : (
          <TextField id={`${name}-${id}`} label={label} name={name} required maxLength={2000} />
        )}
        <div>
          <Button type="submit" size="sm">
            {submit}
          </Button>
        </div>
      </form>
    </details>
  );
}

/** "Mark done" asks how it was confirmed: the API records that note and refuses without one. */
export function CompleteRecommendation({ id, back, action }: { id: string; back: string; action: ActionFn }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-label-xs-medium text-surface-bold underline underline-offset-4 hover:text-brand-bold">
        Mark done
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="back" value={back} />
        <TextField id={`note-${id}`} label="How was it confirmed?" name="note" required className="flex-1" />
        <Button type="submit" size="sm">
          Confirm
        </Button>
      </form>
    </details>
  );
}

export function AddRecommendation({
  txId,
  back,
  action,
  alertId,
}: {
  txId: string;
  back: string;
  action: ActionFn;
  /** Set when it answers an alert: the recommendation is linked to it. */
  alertId?: string;
}) {
  return (
    <details className="border-t border-surface-faint">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-label-sm-medium text-surface-subtle hover:text-surface-bold">
        <IconPlus size={16} />
        Add a recommendation
      </summary>
      <form action={action} className="flex flex-col gap-4 px-5 pb-5">
        <input type="hidden" name="transactionId" value={txId} />
        {alertId ? <input type="hidden" name="alertId" value={alertId} /> : null}
        <input type="hidden" name="back" value={back} />
        <TextField label="Recommendation" name="title" required />
        <TextAreaField label="Detail" name="detail" rows={3} required />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SelectField
            label="Priority"
            name="priority"
            defaultValue="medium"
            options={[
              { value: 'high', label: 'High' },
              { value: 'medium', label: 'Medium' },
              { value: 'low', label: 'Low' },
            ]}
          />
          <SelectField
            label="For"
            name="responsible"
            defaultValue="investee"
            options={[
              { value: 'investee', label: 'The investee' },
              { value: 'prudent', label: 'Prudent' },
              { value: 'investor', label: 'The investor' },
            ]}
          />
          <TextField label="Due (required for the investee)" name="dueDate" type="date" />
        </div>
        <div>
          <Button type="submit">Record recommendation</Button>
        </div>
      </form>
    </details>
  );
}
