import { Card, MoneyText, StatusText, SummaryList } from '@ark-prudent/ui';
import type { MarketView, TransactionDetail } from '../data/types.js';
import { formatDate, shortDate } from './format.js';
import { ProgressBar, Ref, TextLink } from './primitives.js';

export function TransactionFacts({ tx }: { tx: TransactionDetail }) {
  return (
    <SummaryList
      columns={3}
      items={[
        { label: 'Investor', value: tx.investor.name },
        { label: 'Investee', value: tx.investee.name },
        { label: 'Agreement', value: <Ref>{tx.agreementReference}</Ref> },
        { label: 'Commodity', value: `${tx.commodity}, ${tx.expectedVolume} t` },
        {
          label: 'Procurement price',
          value: (
            <>
              <MoneyText amount={tx.procurementPrice} currency={tx.currency} size="sm" /> / t
            </>
          ),
        },
        {
          label: 'Projected sale price',
          value: (
            <>
              <MoneyText amount={tx.projectedSalePrice} currency={tx.currency} size="sm" /> / t
            </>
          ),
        },
        {
          label: 'Capital deployed',
          value: <MoneyText amount={tx.capitalDeployed} currency={tx.currency} size="sm" />,
        },
        { label: 'Term', value: `${formatDate(tx.startDate)} – ${formatDate(tx.maturityDate)}` },
        { label: 'Alert when procurement trails by', value: `${tx.shortfallThresholdPct} %` },
      ]}
    />
  );
}

/** What the latest PUBLISHED report verified. Drafts never reach this panel. */
export function VerifiedCard({ tx }: { tx: TransactionDetail }) {
  const v = tx.verified;
  if (!v)
    return (
      <Card title="Verified on site">
        <p className="text-body-sm-normal text-surface-subtle">
          Nothing yet. Figures appear when Prudent publishes the first monitoring report.
        </p>
      </Card>
    );
  const over = v.procurementShortfallPct > tx.shortfallThresholdPct;
  const pct = Math.round((v.procuredVolume / tx.expectedVolume) * 100);
  return (
    <Card
      title="Verified on site"
      actions={
        <span className="text-label-xs-normal text-surface-subtle">
          <TextLink href={`/reports/${v.report.id}`}>{v.report.reference}</TextLink>,{' '}
          {shortDate(v.report.publishedOn)}
        </span>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-amount-lg text-surface-bold tabular-nums">
            {v.procuredVolume} t{' '}
            <span className="text-label-base-normal text-surface-subtle">
              of {tx.expectedVolume} t procured
            </span>
          </span>
        </div>
        <ProgressBar pct={pct} tone={over ? 'negative' : 'success'} label="Procured against agreed volume" />
        <div className="flex flex-wrap justify-between gap-2 text-body-sm-normal text-surface-subtle">
          <span>{v.stockOnHand} t in store</span>
          <span className={over ? 'text-negative-bold' : undefined}>
            {v.procurementShortfallPct === 0 ? 'On volume' : `${v.procurementShortfallPct} % behind`}
            {over ? `, past the ${tx.shortfallThresholdPct} % threshold` : ''}
          </span>
        </div>
      </div>
    </Card>
  );
}

export function MarketCard({ market }: { market: MarketView | undefined }) {
  if (!market)
    return (
      <Card title="Market value">
        <p className="text-body-sm-normal text-surface-subtle">No price series for this commodity.</p>
      </Card>
    );
  const thin = market.coverPct < 100;
  return (
    <Card
      title="Market value"
      actions={
        market.freshness === 'current' ? (
          <StatusText tone="success">{market.period}</StatusText>
        ) : (
          <StatusText tone="warning">{`Stale · ${market.period}`}</StatusText>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <span className="text-amount-lg text-surface-bold tabular-nums">
          {market.coverPct} %{' '}
          <span className="text-label-base-normal text-surface-subtle">cover of what is outstanding</span>
        </span>
        <ProgressBar
          pct={Math.min(100, market.coverPct)}
          tone={thin ? 'warning' : 'success'}
          label="Stock value against outstanding principal"
        />
        <div className="flex flex-wrap justify-between gap-2 text-body-sm-normal text-surface-subtle">
          <span>
            Stock worth <MoneyText amount={market.stockValue} currency={market.currency} size="sm" compact />{' '}
            at <MoneyText amount={market.pricePerTonne} currency={market.currency} size="sm" compact /> / t
          </span>
          <a
            href={market.sourceUrl}
            className="underline underline-offset-4 hover:text-surface-bold"
            rel="noreferrer noopener"
            target="_blank"
          >
            {market.source}
          </a>
        </div>
      </div>
    </Card>
  );
}
