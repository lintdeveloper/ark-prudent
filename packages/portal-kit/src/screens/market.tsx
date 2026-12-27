import {
  Card,
  EmptyState,
  Figures,
  MoneyText,
  PageHeading,
  StatusText,
  Table,
  Td,
  Th,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { PageCrumb } from '../client/index.js';
import type { MarketExposureView, SeriesView } from '../data/types.js';
import { isIsoDate } from '../actions/forms.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, formatTimestamp, one, type SearchParams } from '../views/format.js';
import { ActionMessages, TextLink } from '../views/primitives.js';

/** A value in a series' own currency and unit, as the source quotes it: "USD 312.40 / tonne". */
export function quoted(value: number, s: Pick<SeriesView, 'currency' | 'unit'>): string {
  return `${s.currency} ${value.toLocaleString('en-NG', { maximumFractionDigits: 2 })} / ${s.unit}`;
}

/** A period as its cadence reads it: a monthly price is "March 2027", a daily one a date. */
export function periodText(period: string, cadence: SeriesView['cadence']): string {
  return cadence === 'monthly'
    ? new Date(`${period}T00:00:00Z`).toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : formatDate(period);
}

/** Whose book the exposure is: the whole book for Prudent, the investor's own for an investor. */
const SCOPE: Partial<Record<PortalId, string>> = {
  admin: 'Every active transaction in the book',
  investor: 'The active transactions you finance',
};

function ExposureFigures({ e }: { e: MarketExposureView }) {
  const fall = e.totals.sensitivity.find((x) => x.fallPct === 20) ?? e.totals.sensitivity.at(-1);
  return (
    <Figures
      lead={{
        label: 'Market value of verified stock',
        value: <MoneyText amount={e.totals.markToMarket} currency="NGN" size="xl" compact />,
        detail: e.totals.includesSimulated ? 'Includes simulated prices' : 'At the latest market prices',
      }}
      items={[
        {
          label: 'Outstanding principal',
          value: <MoneyText amount={e.totals.outstanding} currency="NGN" size="md" compact />,
        },
        {
          label: 'Cover',
          value: e.totals.coverPct === null ? '—' : `${e.totals.coverPct} %`,
          detail: 'Market value against outstanding',
        },
        {
          label: fall ? `If prices fall ${fall.fallPct} %` : 'Sensitivity',
          value: fall ? <MoneyText amount={`-${fall.loss}`} currency="NGN" size="md" compact /> : '—',
          detail: fall ? 'Off the market value' : undefined,
        },
      ]}
    />
  );
}

function ExposureTable({ e }: { e: MarketExposureView }) {
  if (e.commodities.length === 0)
    return (
      <EmptyState
        title="Nothing valued yet"
        description="Exposure appears once a published report verifies a volume."
      />
    );
  const falls = e.totals.sensitivity.map((x) => x.fallPct);
  return (
    <Table caption="Exposure by commodity">
      <thead>
        <tr>
          <Th>Commodity</Th>
          <Th align="right">Transactions</Th>
          <Th align="right">Verified volume</Th>
          <Th align="right">Market value</Th>
          <Th align="right">Outstanding</Th>
          <Th align="right">Cover</Th>
          {falls.map((f) => (
            <Th key={f} align="right">
              −{f} %
            </Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {e.commodities.map((c) => (
          <tr key={`${c.commodity}-${c.unit}`}>
            <Td>
              <span className="flex flex-wrap items-center gap-2">
                {c.commodity}
                {c.anyStale ? <StatusText tone="warning">Stale price</StatusText> : null}
                {c.origins.includes('simulated') ? <StatusText tone="neutral">Simulated</StatusText> : null}
              </span>
            </Td>
            <Td align="right">{c.transactions}</Td>
            <Td align="right">
              {c.verifiedVolume.toLocaleString('en-NG')} {c.unit}
            </Td>
            <Td align="right">
              <MoneyText amount={c.markToMarket} currency="NGN" size="sm" compact />
            </Td>
            <Td align="right">
              <MoneyText amount={c.outstanding} currency="NGN" size="sm" compact />
            </Td>
            <Td align="right">{c.coverPct === null ? '—' : `${c.coverPct} %`}</Td>
            {falls.map((f) => {
              const loss = c.sensitivity.find((x) => x.fallPct === f)?.loss;
              return (
                <Td key={f} align="right">
                  {loss ? <MoneyText amount={`-${loss}`} currency="NGN" size="sm" compact /> : '—'}
                </Td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function SeriesList({ items }: { items: SeriesView[] }) {
  if (items.length === 0) return <EmptyState title="No price series" />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((s) => (
        <li key={s.code}>
          <a
            href={`/market/${encodeURIComponent(s.code)}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 outline-none hover:bg-surface-flat-hover focus-visible:bg-surface-flat-hover"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-label-base-medium text-surface-bold">{s.description}</span>
              <span className="truncate text-body-sm-normal text-surface-subtle">
                {s.source.name} · {s.cadence}
                {s.latest
                  ? ` · ${quoted(s.latest.value, s)} for ${periodText(s.latest.period, s.cadence)} · retrieved ${formatTimestamp(s.latest.retrievedAt)}`
                  : ' · no value yet'}
              </span>
            </span>
            <span className="flex items-center gap-3">
              {s.origin === 'simulated' ? <StatusText tone="neutral">Simulated</StatusText> : null}
              {s.fetch.failures > 0 ? <StatusText tone="negative">Fetch failing</StatusText> : null}
              {s.latest ? (
                <StatusText tone={s.latest.freshness === 'current' ? 'success' : 'warning'}>
                  {s.latest.freshness === 'current' ? 'Current' : 'Stale'}
                </StatusText>
              ) : null}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Commodity exposure at today's prices (ADR-028): for Prudent across the book, for an investor over
 * its own active transactions; the API decides which transactions count. Then every price series
 * the valuation uses, with where it comes from and how fresh it is.
 */
export async function MarketScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams: SearchParams;
}) {
  const { data } = await requireMember(portal);
  const [exposure, series] = await Promise.all([data.marketExposure(), data.marketSeries()]);
  return (
    <>
      <PageHeading title="Market" description={SCOPE[portal]} />
      <ActionMessages searchParams={searchParams} />
      <div className="flex flex-col gap-6">
        <ExposureFigures e={exposure} />
        <Card title="Exposure by commodity" padded={false}>
          <ExposureTable e={exposure} />
        </Card>
        {exposure.notValued.length > 0 ? (
          <Card title="Not valued" count={exposure.notValued.length} padded={false}>
            <ul className="flex flex-col divide-y divide-surface-faint">
              {exposure.notValued.map((n) => (
                <li
                  key={n.transactionId}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <TextLink href={`/transactions/${n.transactionId}`}>{n.reference}</TextLink>
                  <span className="text-body-sm-normal text-surface-subtle">{n.reason}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <Card title="Price series" count={series.length} padded={false}>
          <SeriesList items={series} />
        </Card>
      </div>
    </>
  );
}

/** One series: its source and licence, how fetching goes, and its observations (latest revision each). */
export async function SeriesScreen({
  portal,
  params,
  searchParams,
}: {
  portal: PortalId;
  params: Promise<{ code: string }>;
  searchParams: SearchParams;
}) {
  const { code } = await params;
  const q = await searchParams;
  const { data } = await requireMember(portal);
  const from = one(q.from);
  const to = one(q.to);
  const range = {
    ...(from && isIsoDate(from) ? { from } : {}),
    ...(to && isIsoDate(to) ? { to } : {}),
  };
  const [all, observations] = await Promise.all([
    data.marketSeries(),
    data.observations(decodeURIComponent(code), range),
  ]);
  const s = all.find((x) => x.code === decodeURIComponent(code));
  if (!s || !observations) notFound();
  const newest = [...observations].reverse();
  return (
    <>
      <PageCrumb label={s.description} />
      <PageHeading
        title={s.description}
        description={`${s.source.name} · ${s.cadence} · ${s.currency} per ${s.unit}`}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card title="Observations" count={observations.length} padded={false}>
          {newest.length === 0 ? (
            <EmptyState title="No observations in this range" />
          ) : (
            <Table caption="Observations, newest first">
              <thead>
                <tr>
                  <Th>Period</Th>
                  <Th align="right">Value</Th>
                  <Th align="right">Revision</Th>
                  <Th>Retrieved (WAT)</Th>
                </tr>
              </thead>
              <tbody>
                {newest.map((o) => (
                  <tr key={o.period}>
                    <Td className="whitespace-nowrap">{periodText(o.period, s.cadence)}</Td>
                    <Td align="right">{quoted(o.value, s)}</Td>
                    <Td align="right">{o.revision}</Td>
                    <Td className="whitespace-nowrap">{formatTimestamp(o.retrievedAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <aside className="flex flex-col gap-3">
          <Card title="Source">
            <div className="flex flex-col gap-2 text-body-sm-normal">
              <a
                href={s.source.url}
                className="underline underline-offset-4 hover:text-surface-bold"
                rel="noreferrer noopener"
                target="_blank"
              >
                {s.source.name}
              </a>
              <p className="text-surface-subtle">{s.source.licence}</p>
              <p className="text-surface-subtle">
                {s.origin === 'simulated' ? 'Simulated values, not market data.' : 'Market data.'}
              </p>
            </div>
          </Card>
          <Card title="Fetching">
            <div className="flex flex-col gap-1 text-body-sm-normal text-surface-subtle">
              <span>Last success: {s.fetch.lastSuccessOn ? formatDate(s.fetch.lastSuccessOn) : 'never'}</span>
              {s.fetch.failures > 0 ? (
                <span>
                  {s.fetch.failures} failed {s.fetch.failures === 1 ? 'attempt' : 'attempts'} since
                  {s.fetch.lastError ? `: ${s.fetch.lastError}` : ''}
                </span>
              ) : (
                <span>No failures.</span>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}
