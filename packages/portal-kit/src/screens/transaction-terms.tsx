import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  MoneyText,
  PageHeading,
  SelectField,
  StatusText,
  SummaryList,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { can } from '../auth/permissions.js';
import { PageCrumb } from '../client/index.js';
import type { AccessGrantView, AmendmentView, RepaymentView, TransactionDetail } from '../data/types.js';
import { today } from '../lib/today.js';
import { requireMember } from '../server/member.js';
import { formatDate, type SearchParams } from '../views/format.js';
import { ActionMessages } from '../views/primitives.js';
import { nairaInput } from './milestones.js';
import type { ActionFn, IdParams, PortalActions } from './shared.js';

/** A stored decimal without insignificant zeros, for an input: "1200.500" → "1200.5". */
export function volumeInput(decimal: string): string {
  return decimal.includes('.') ? decimal.replace(/0+$/, '').replace(/\.$/, '') : decimal;
}

/** Basis points as the percentage the form takes: 1250 → "12.5". */
export const thresholdInput = (bps: number) => String(bps / 100);

function NotYours({ title }: { title: string }) {
  return (
    <Card>
      <EmptyState
        title={title}
        description="An analyst or administrator opens transactions and changes their terms; only an administrator closes one."
      />
    </Card>
  );
}

/** The terms every transaction has, shared by the new and the change forms. */
function TermFields({ terms, lockedHint }: { terms?: TransactionDetail['terms']; lockedHint?: string }) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label="Commodity"
          name="commodity"
          defaultValue={terms?.commodity ?? ''}
          placeholder="Soybeans"
          required
          maxLength={60}
          hint={lockedHint}
        />
        <TextField
          label="Unit"
          name="unit"
          defaultValue={terms?.unit ?? 'tonne'}
          required
          maxLength={20}
          hint={lockedHint}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label="Capital deployed (₦)"
          name="capitalDeployed"
          inputMode="decimal"
          defaultValue={terms ? nairaInput(terms.capitalDeployed) : ''}
          placeholder="50,000,000"
          required
        />
        <TextField
          label="Expected volume"
          name="expectedVolume"
          inputMode="decimal"
          defaultValue={terms ? volumeInput(terms.expectedVolume) : ''}
          placeholder="120"
          required
        />
        <TextField
          label="Procurement price per unit (₦)"
          name="procurementPrice"
          inputMode="decimal"
          defaultValue={terms ? nairaInput(terms.procurementPrice) : ''}
          required
        />
        <TextField
          label="Projected sale price per unit (₦)"
          name="projectedSalePrice"
          inputMode="decimal"
          defaultValue={terms ? nairaInput(terms.projectedSalePrice) : ''}
          required
        />
        <TextField
          label="Start"
          name="startDate"
          type="date"
          defaultValue={terms?.startDate ?? today()}
          required
          hint={lockedHint}
        />
        <TextField
          label="Maturity"
          name="maturityDate"
          type="date"
          defaultValue={terms?.maturityDate}
          required
          data-min-from="startDate"
        />
      </div>
      <TextField
        label="Alert when procurement trails by (%)"
        name="threshold"
        inputMode="decimal"
        defaultValue={terms ? thresholdInput(terms.deviationThresholdBps) : '10'}
        hint="A published report whose verified volume trails the plan by more than this raises an alert."
        required
      />
    </>
  );
}

export async function NewTransactionScreen({
  searchParams,
  actions,
}: {
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { data, viewer } = await requireMember('admin');
  if (!can(viewer, 'openTransaction') || !actions.createTransaction)
    return (
      <>
        <PageHeading title="Open a transaction" />
        <NotYours title="Your role cannot open transactions" />
      </>
    );
  const [investees, investors] = await Promise.all([
    data.organizations({ type: 'investee' }),
    data.organizations({ type: 'investor' }),
  ]);
  const active = <T extends { status: string }>(list: T[]) => list.filter((o) => o.status === 'active');
  return (
    <>
      <PageCrumb label="Open a transaction" />
      <PageHeading
        title="Open a transaction"
        description="The investor gets access under the agreement you name; the investee sees its own transaction."
      />
      <ActionMessages searchParams={searchParams} />
      <Card>
        <form action={actions.createTransaction} className="flex flex-col gap-5">
          <input type="hidden" name="back" value="/transactions/new" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField
              label="Investee"
              name="investeeOrganizationId"
              required
              placeholder="Choose the investee"
              options={active(investees).map((o) => ({ value: o.id, label: o.name }))}
            />
            <SelectField
              label="Investor"
              name="investorOrganizationId"
              required
              placeholder="Choose the investor"
              options={active(investors).map((o) => ({ value: o.id, label: o.name }))}
            />
            <TextField
              label="Reference"
              name="reference"
              placeholder="TX-KANO-MAIZE-01"
              hint="Capital letters, digits and hyphens. It cannot change later."
              required
              maxLength={40}
            />
            <TextField
              label="Financing agreement reference"
              name="agreementReference"
              placeholder="AGR-2026-014"
              hint="The contract that gives the investor access to this transaction."
              required
              maxLength={80}
            />
          </div>
          <TermFields />
          <div className="flex gap-3">
            <Button type="submit">Open the transaction</Button>
            <ButtonLink href="/transactions" variant="secondary">
              Cancel
            </ButtonLink>
          </div>
        </form>
      </Card>
    </>
  );
}

export async function AmendTransactionScreen({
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
  const tx = await data.transaction(id);
  if (!tx) notFound();
  const reports = await data.reports({ transactionId: id });
  const t = tx.terms;
  const was: Record<string, string> = {
    commodity: t.commodity,
    unit: t.unit,
    capitalDeployed: t.capitalDeployed,
    expectedVolume: t.expectedVolume,
    procurementPrice: t.procurementPrice,
    projectedSalePrice: t.projectedSalePrice,
    startDate: t.startDate,
    maturityDate: t.maturityDate,
    deviationThresholdBps: String(t.deviationThresholdBps),
  };
  // The API's rule (ADR-031): any report, a draft included, or any repayment fixes these.
  const locked = tx.repayments.length > 0 || reports.length > 0;
  return (
    <>
      <PageCrumb label={`Change ${tx.reference}`} />
      <PageHeading
        title="Change the terms"
        description="Every changed term is recorded with its old and new value. The investor never changes: that would be a transfer."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'amendTransaction') || !actions.amendTransaction ? (
        <NotYours title="Your role cannot change terms" />
      ) : tx.status !== 'active' ? (
        <Card>
          <EmptyState
            title="This transaction is closed"
            description="A closed transaction's terms are final."
            action={<ButtonLink href={`/transactions/${id}`}>Back to the transaction</ButtonLink>}
          />
        </Card>
      ) : (
        <Card>
          <form action={actions.amendTransaction} className="flex flex-col gap-5">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="back" value={`/transactions/${id}/amend`} />
            {Object.entries(was).map(([k, v]) => (
              <input key={k} type="hidden" name={`was.${k}`} value={v} />
            ))}
            <SelectField
              label="Kind of change"
              name="kind"
              required
              defaultValue="correction"
              options={[
                { value: 'correction', label: 'Correction: a value was entered wrong' },
                { value: 'amendment', label: 'Amendment: the parties agreed new terms' },
              ]}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                label="Amendment reference"
                name="amendmentReference"
                hint="For an amendment: the signed variation's reference."
                maxLength={80}
              />
              <TextField
                label="Takes effect"
                name="effectiveDate"
                type="date"
                hint="For an amendment: the date in the agreement."
              />
            </div>
            <TermFields
              terms={t}
              lockedHint={locked ? 'Fixed now that a report or repayment exists.' : undefined}
            />
            <TextAreaField
              label="Why it is changing"
              name="reason"
              rows={3}
              maxLength={1000}
              hint="Required for a correction; optional for an amendment."
            />
            <div className="flex gap-3">
              <Button type="submit">Save the change</Button>
              <ButtonLink href={`/transactions/${id}`} variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

/** A changed term's value as the page shows it: a date formatted like every other date. */
export const shownTerm = (c: { date: boolean }, value: string) => (c.date ? formatDate(value) : value);

/** Every correction and amendment, oldest first, each change with its old and new value (ADR-031). */
export function AmendmentHistory({ items }: { items: AmendmentView[] }) {
  if (items.length === 0)
    return <EmptyState title="No changes" description="The terms are as the transaction was opened." />;
  return (
    <ol className="flex flex-col divide-y divide-surface-faint">
      {items.map((a) => (
        <li key={a.id} className="flex flex-col gap-2 px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusText tone={a.kind === 'amendment' ? 'info' : 'neutral'}>
              {a.kind === 'amendment' ? 'Amendment' : 'Correction'}
            </StatusText>
            <span className="text-label-sm-medium">
              {a.by} · {formatDate(a.on)}
            </span>
            {a.reference ? (
              <span className="text-body-sm-normal text-surface-subtle">
                {a.reference}
                {a.effectiveDate ? `, effective ${formatDate(a.effectiveDate)}` : ''}
              </span>
            ) : null}
          </div>
          <ul className="flex flex-col gap-1 text-body-sm-normal">
            {a.changes.map((c) => (
              <li key={c.term}>
                <span className="text-surface-subtle">{c.term}:</span> {shownTerm(c, c.from)} →{' '}
                <strong>{shownTerm(c, c.to)}</strong>
              </li>
            ))}
          </ul>
          {a.reason ? <p className="text-body-sm-normal text-surface-subtle">{a.reason}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** Who has contractual sight of the transaction, under which agreement, and how it ended (ADR-033). */
export function AccessGrantList({ items }: { items: AccessGrantView[] }) {
  if (items.length === 0) return <EmptyState title="No access grants" />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((g) => (
        <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-label-sm-medium">{g.investor.name}</span>
            <span className="text-body-sm-normal text-surface-subtle">
              Agreement {g.agreementReference} · from {formatDate(g.from)}
              {g.ended
                ? ` · ended ${formatDate(g.ended.on)}${g.ended.byClosure ? ' at closure, read-only since' : ''}`
                : ''}
            </span>
          </div>
          <StatusText tone={g.status === 'active' ? 'success' : 'neutral'}>
            {g.status === 'active' ? 'Active' : 'Ended'}
          </StatusText>
        </li>
      ))}
    </ul>
  );
}

/** A closed transaction, as every portal sees it: when, by whom, why. */
export function ClosedCard({ closed }: { closed: NonNullable<TransactionDetail['closed']> }) {
  return (
    <Card title="Closed">
      <SummaryList
        columns={3}
        items={[
          { label: 'Closed on', value: formatDate(closed.on) },
          { label: 'By', value: closed.by },
          { label: 'Reason', value: closed.reason },
        ]}
      />
    </Card>
  );
}

/**
 * Close, for an administrator. While principal is outstanding the form is not offered and the card
 * says what is left; the API refuses either way, and also refuses open work it alone can count.
 */
export function CloseTransaction({
  tx,
  back,
  action,
}: {
  tx: TransactionDetail;
  back: string;
  action: ActionFn;
}) {
  const owed = BigInt(tx.outstandingPrincipal) > 0n;
  return (
    <section id="close" className="scroll-mt-6">
      <Card
        title="Close the transaction"
        description="Once no principal is outstanding and no activity milestone, unfinished report or recommendation is open. The investor keeps read-only sight of it."
      >
        {owed ? (
          <p className="text-body-sm-normal text-surface-subtle">
            <MoneyText amount={tx.outstandingPrincipal} currency={tx.currency} size="xs" /> is still
            outstanding. Record the repayments first.
          </p>
        ) : (
          <form action={action} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={tx.id} />
            <input type="hidden" name="back" value={back} />
            <TextAreaField label="Why it is closing" name="reason" rows={2} required maxLength={500} />
            <div>
              <Button type="submit" variant="secondary">
                Close the transaction
              </Button>
            </div>
          </form>
        )}
      </Card>
    </section>
  );
}

/** A repayment can be reversed once, and a reversal never: a compensating entry, not an edit (ADR-034). */
export const isReversible = (r: RepaymentView) => r.kind === 'repayment' && r.reversedBy === null;

export function ReverseRepayment({
  txId,
  repayment,
  back,
  action,
}: {
  txId: string;
  repayment: RepaymentView;
  back: string;
  action: ActionFn;
}) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-label-sm-medium text-brand-bold">Reverse</summary>
      <form action={action} className="mt-3 flex flex-col gap-3">
        <input type="hidden" name="transactionId" value={txId} />
        <input type="hidden" name="repaymentId" value={repayment.id} />
        <input type="hidden" name="back" value={back} />
        <TextField
          label="Reversal reference"
          name="reference"
          defaultValue={`REV-${repayment.reference}`.slice(0, 80)}
          required
          maxLength={80}
        />
        <TextAreaField label="Why it is reversed" name="reason" rows={2} required maxLength={500} />
        <div>
          <Button type="submit" variant="secondary">
            Reverse the whole amount
          </Button>
        </div>
      </form>
    </details>
  );
}
