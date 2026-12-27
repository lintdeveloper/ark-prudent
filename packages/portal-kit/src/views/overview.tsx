import {
  Card,
  cx,
  IconArrowRight,
  IconTile,
  IconWarning,
  Meter,
  MoneyText,
  type Icon,
  type TileTone,
} from '@ark-prudent/ui';
import type { Portfolio, TransactionSummary } from '../data/types.js';
import { pctOf } from './format.js';
import { Ref, RowLink } from './primitives.js';
import { FOCUS, MORE_LINK } from './styles.js';

/**
 * A figure that is also a way in: what needs attention, how many, and a link to exactly that list.
 * The icon tile's tone says how urgent; the number says how much.
 */
export function AttentionTile({
  href,
  icon,
  tone,
  label,
  value,
  detail,
}: {
  href: string;
  icon: Icon;
  tone: TileTone;
  label: string;
  value: number;
  detail?: string;
}) {
  return (
    <a
      href={href}
      className={cx(
        'group flex items-center gap-4 rounded-2xl border border-surface-faint bg-surface-flat p-4 shadow-xs transition-[border-color,box-shadow] hover:border-surface-subtle hover:shadow-sm',
        FOCUS,
      )}
    >
      <IconTile icon={icon} tone={value === 0 ? 'neutral' : tone} size="lg" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-label-sm-medium text-surface-subtle">{label}</span>
        <span className="flex items-baseline gap-2">
          <span className="text-amount-lg text-surface-bold tabular-nums">{value}</span>
          {detail ? (
            <span className="truncate text-label-xs-normal text-surface-subtle">{detail}</span>
          ) : null}
        </span>
      </span>
      <IconArrowRight
        size={16}
        className="shrink-0 text-surface-muted transition-transform group-hover:translate-x-0.5 group-hover:text-surface-bold"
      />
    </a>
  );
}

/**
 * The book at a glance: what is out, how much has come back, and the same split for every
 * transaction, so the one lagging behind shows before a number is read.
 */
export function BookPanel({
  portfolio: p,
  transactions,
  title = 'The book',
  lead = 'Outstanding principal',
  deployed = 'Deployed',
  counterparty = 'investee',
}: {
  portfolio: Portfolio;
  transactions: TransactionSummary[];
  title?: string;
  lead?: string;
  deployed?: string;
  /** Who each row names: the side of the deal the reader is not on. */
  counterparty?: 'investee' | 'investor';
}) {
  const repaid = Number(p.principalRepaid);
  const outstanding = Number(p.outstandingPrincipal);
  const pct = pctOf(p.principalRepaid, p.capitalDeployed);
  return (
    <Card
      title={title}
      actions={
        <a href="/transactions" className={MORE_LINK}>
          All transactions
        </a>
      }
      padded={false}
    >
      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div className="flex flex-col gap-1">
            <span className="text-label-sm-medium text-surface-subtle">{lead}</span>
            <MoneyText
              amount={p.outstandingPrincipal}
              currency={p.currency}
              size="xl"
              compact
              className="text-surface-bold"
            />
          </div>
          <dl className="flex gap-8">
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">{deployed}</dt>
              <dd className="text-label-lg-semibold text-surface-bold">
                <MoneyText amount={p.capitalDeployed} currency={p.currency} size="md" compact />
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">Repaid</dt>
              <dd className="text-label-lg-semibold text-surface-bold">
                <MoneyText amount={p.principalRepaid} currency={p.currency} size="md" compact />
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">Transactions</dt>
              <dd className="text-label-lg-semibold text-surface-bold tabular-nums">{p.transactionCount}</dd>
            </div>
          </dl>
        </div>
        <Meter
          label="Principal"
          segments={[
            { value: repaid, label: 'Repaid', tone: 'brand', display: `${pct}%` },
            { value: outstanding, label: 'Outstanding', tone: 'track', display: `${100 - pct}%` },
          ]}
        />
      </div>
      <ul className="flex flex-col divide-y divide-surface-faint border-t border-surface-faint">
        {transactions.map((t) => {
          const paid = pctOf(t.principalRepaid, t.capitalDeployed);
          return (
            <li key={t.id}>
              <RowLink
                href={`/transactions/${t.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_7rem]"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <Ref>{t.reference}</Ref>
                    {t.unresolvedAlerts > 0 ? (
                      <span className="flex items-center gap-1 text-label-xs-medium text-negative-bold">
                        <IconWarning size={12} weight="fill" />
                        {t.unresolvedAlerts}
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate text-body-sm-normal text-surface-subtle">
                    {t.commodity} · {t[counterparty].name}
                  </span>
                </span>
                <span className="order-last col-span-2 flex items-center gap-3 md:order-none md:col-span-1">
                  <span className="flex-1">
                    <Meter
                      label={`${t.reference} principal`}
                      height="sm"
                      legend={false}
                      segments={[
                        { value: Number(t.principalRepaid), label: 'Repaid', tone: 'brand' },
                        { value: Number(t.outstandingPrincipal), label: 'Outstanding', tone: 'track' },
                      ]}
                    />
                  </span>
                  <span className="w-9 text-right text-label-xs-medium text-surface-subtle tabular-nums">
                    {paid}%
                  </span>
                </span>
                <span className="text-right">
                  <MoneyText
                    amount={t.outstandingPrincipal}
                    currency={t.currency}
                    size="sm"
                    compact
                    className="font-medium text-surface-bold"
                  />
                </span>
              </RowLink>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
