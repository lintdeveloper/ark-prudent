import { Card, MoneyText, StatusText, SummaryList } from '@ark-prudent/ui';
import type { MarketUnavailableView, MarketView, TransactionDetail } from '../data/types.js';
import { formatDate, formatTimestamp, shortDate } from './format.js';
import { ProgressBar, Ref, TextLink } from './primitives.js';

export function TransactionFacts({ tx }: { tx: TransactionDetail }) {
  return (
    <SummaryList
      columns={3}
      items={[
        { label: 'Investor', value: tx.investor.name },
        { label: 'Investee', value: tx.investee.name },
        { label: 'Reference', value: <Ref>{tx.reference}</Ref> },
        { label: 'Commodity', value: `${tx.commodity}, ${tx.expectedVolume} ${tx.unit}` },
        {
          label: 'Procurement price',
          value: (
            <>
              <MoneyText amount={tx.procurementPrice} currency={tx.currency} size="sm" /> / {tx.unit}
            </>
          ),
        },
        {
          label: 'Projected sale price',
          value: (
            <>
              <MoneyText amount={tx.projectedSalePrice} currency={tx.currency} size="sm" /> / {tx.unit}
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
  const pct = Math.round((v.verifiedVolume / tx.expectedVolume) * 100);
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
            {v.verifiedVolume} {tx.unit}{' '}
            <span className="text-label-base-normal text-surface-subtle">
              of {tx.expectedVolume} {tx.unit} procured
            </span>
          </span>
        </div>
        <ProgressBar pct={pct} tone={over ? 'negative' : 'success'} label="Procured against agreed volume" />
        <div className="flex flex-wrap justify-end gap-2 text-body-sm-normal text-surface-subtle">
          <span className={over ? 'text-negative-bold' : undefined}>
            {v.procurementShortfallPct === 0 ? 'On volume' : `${v.procurementShortfallPct} % behind`}
            {over ? `, past the ${tx.shortfallThresholdPct} % threshold` : ''}
          </span>
        </div>
      </div>
    </Card>
  );
}

const ORIGIN_LABEL = { market: null, derived: 'Derived from a benchmark', simulated: 'Simulated' } as const;

export function MarketCard({ market }: { market: MarketView | MarketUnavailableView | undefined }) {
  if (!market || 'unavailable' in market)
    return (
      <Card title="Market value">
        <p className="text-body-sm-normal text-surface-subtle">
          {market?.unavailable ?? 'No market price for this commodity.'}
        </p>
      </Card>
    );
  const origin = ORIGIN_LABEL[market.origin];
  const cover = market.coverPct;
  const thin = cover !== null && cover < 100;
  return (
    <Card
      title="Market value"
      actions={
        <span className="flex flex-wrap items-center gap-2">
          {origin ? <StatusText tone="warning">{origin}</StatusText> : null}
          {market.freshness === 'current' ? (
            <StatusText tone="success">{market.period}</StatusText>
          ) : (
            <StatusText tone="warning">{`Stale · ${market.period}`}</StatusText>
          )}
        </span>
      }
    >
      <div className="flex flex-col gap-3">
        {cover === null || market.verifiedValue === null ? (
          <p className="text-body-sm-normal text-surface-subtle">
            Cover appears once a published report verifies a volume.
          </p>
        ) : (
          <>
            <span className="text-amount-lg text-surface-bold tabular-nums">
              {cover} %{' '}
              <span className="text-label-base-normal text-surface-subtle">cover of what is outstanding</span>
            </span>
            <ProgressBar
              pct={Math.min(100, cover)}
              tone={thin ? 'warning' : 'success'}
              label="Verified volume at today's price against outstanding principal"
            />
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2 text-body-sm-normal text-surface-subtle">
          <span>
            {market.verifiedValue !== null && (
              <>
                Verified volume worth{' '}
                <MoneyText amount={market.verifiedValue} currency={market.currency} size="sm" compact />{' '}
                at{' '}
              </>
            )}
            <MoneyText amount={market.pricePerTonne} currency={market.currency} size="sm" compact /> /{' '}
            {market.unit}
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
        <p className="text-label-xs-normal text-surface-subtle">
          {`Retrieved ${formatTimestamp(market.fetchedAt)}.`}
          {origin ? ` ${market.basisNote}` : null}
        </p>
      </div>
    </Card>
  );
}
