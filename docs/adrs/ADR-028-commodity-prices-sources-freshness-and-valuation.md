# ADR-028: Commodity prices come from named public sources, carry their origin and freshness on every value, and value each transaction's verified stock

**Status:** Accepted — built in S1/session-12 and merged to develop (PR #7); portal screen S1/session-31; running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-12
**Supersedes / amends:** — Builds on ADR-024 (money as kobo strings), ADR-023 (record-level access)
and ADR-027 (the verified volume comes from the latest published report).

## Context

- Assessment §4 asks for at least one **functional external commodity-price integration**, prices
  associated with transactions, **currencies and units shown**, **sources and last-updated
  timestamps**, and **unavailable or outdated data handled**. Desirable: history, more than one
  source, prevailing vs procurement vs projected selling price, profitability and margins, price
  exposure, adverse-move alerts. **Simulated prices are allowed if clearly identified.** Acceptance
  check **A9**.
- Research for this session ([P] primary source fetched and read, [S] secondary, [I] our inference):
  - **IMF Primary Commodity Prices (PCPS)**, SDMX 2.1 JSON at `api.imf.org`, no key [P]: monthly
    soybeans (`PSOYB`, USD per metric tonne; Nov 2026 = 445.17) and **lithium, 99% battery grade**
    (`PLITH`, USD per tonne; Nov 2026 = 117,142.59). Fetched live on 2026-12-25.
  - **CBN exchange rates**, JSON at `cbn.gov.ng/api/GetAllExchangeRates*`, no key [P]: daily official
    NGN per USD (`centralrate`; 24 Dec 2026 = 1,396.96).
  - **open.er-api.com** [P]: a free daily USD rate set, used only as a second FX source.
  - **Sesame**: no free, keyless source. AFEX needs a key, Tridge answers 403, FAOSTAT 401 [P]. The
    NCX market ticker read ₦1,320–1,600 per kg on 2026-12-25 [S].
  - **Lithium ore is not lithium metal** [I]: the sample deal is priced at ₦3m per tonne; the
    battery-grade benchmark is about ₦163m per tonne. Valuing ore at the metal price would overstate
    it some fiftyfold.
  - **Horizon check** [I]: IMF soybeans × the CBN rate ≈ ₦622k per tonne, against the sample's
    procurement of ₦500k and projection of ₦620k, so the sample assumptions are market-plausible.
  - Market-data practice [S]: LSEG/Refinitiv marks delayed values in the instrument itself rather
    than hiding them; fund-valuation policy under SEC Rule 2a-5 expects documented stale-price
    analysis, and **no regulator sets a day count** — staleness is a per-source policy. Price pages
    that do this well (Mansa Markets, Tridge) separate the price type, the cadence and the as-of date
    from the publication date.

## Decision

### Sources and storage

1. **A catalogue in code** (`packages/market-data`): five series, each with its source, URL,
   licence note, currency, unit, cadence, staleness window, priority and **basis**. The migration
   inserts the same rows into `price_series`; an integration test keeps the two identical.
   | Series          | Source            | Unit      | Cadence (stale after) | Basis          |
   | --------------- | ----------------- | --------- | --------------------- | -------------- |
   | `imf-soybeans`  | IMF PCPS `PSOYB`  | USD/tonne | monthly (45 d)        | direct         |
   | `imf-lithium`   | IMF PCPS `PLITH`  | USD/tonne | monthly (45 d)        | **index**      |
   | `sim-sesame-ng` | **simulated**     | NGN/tonne | daily (2 d)           | direct         |
   | `cbn-usd-ngn`   | CBN official rate | NGN/USD   | daily (4 d)           | FX, priority 1 |
   | `oer-usd-ngn`   | open.er-api.com   | NGN/USD   | daily (4 d)           | FX, priority 2 |
2. **`origin` is `market` or `simulated`, with no default** — a series that does not say what it is
   cannot be inserted. A simulated series' description must begin `SIMULATED` (CHECK), so no screen
   can show it without the word.
3. **Observations are append-only** (`price_observations`, UPDATE/DELETE/TRUNCATE refused by trigger
   for every role). A changed value for a period is a **new revision**; an unchanged value writes
   nothing (compared as numbers, so trailing zeros are not a change). Each row records when we
   obtained it and how: `live`, `snapshot` or `generated`.
4. **A simulated value can never stand in for a market one**: a trigger refuses a `generated` value
   on a market series and anything but `generated` on a simulated one.
5. **Global reference data, not tenant data**: no tenant column and no row-level security. The API
   role may only read; the worker role may insert observations and update **only** the four
   fetch-status columns of a series (column-level grant).

### Ingestion (prudent-worker)

6. `MarketDataService` runs one cycle at start, then every `MARKET_POLL_INTERVAL_MS` (default 15
   min), never overlapping itself. Per series: a simulated series is generated through today; a
   market series with **no data** first loads its **recorded snapshot** — a real response captured
   on 2026-12-25 and shipped in the image, keeping its own retrieval time — so a fresh deployment
   shows real, honestly dated prices even if a source is down. In `live` mode a market series is
   then fetched when due (12 h monthly, 3 h daily), with timeouts, retries with jittered backoff,
   and per-series backoff after failures (5 min doubling to 6 h). **A failed fetch is recorded and
   the last real value stays and ages; nothing is substituted.** A series that has never fetched successfully, or not for 20 days, asks the source for its **history** (CBN's full file) so a missed month is refilled. On shutdown the worker starts no further series and waits at most 5 s for the one in flight (price writes are append-only and idempotent), so a hanging source cannot turn a clean stop into a failed exit. `MARKET_DATA_MODE=snapshot` never
   touches the network (tests, offline demos); `off` disables it.
7. Every parser **fails closed**: a wrong indicator, a non-monthly period, a non-numeric or
   negative value, or a future period rejects the whole response rather than storing part of it.

### Valuation (prudent-platform, `GET /v1/transactions/:id/market`)

8. **Conversion**: a USD price for a period is converted at the **mean of the official daily rates in
   that same period** (the month, for a monthly price), from the highest-priority FX series that
   has any; otherwise the latest rate on or before the period's end. **That fallback is stale** when it is older than the FX series' staleness window at the period's end (`conversion.rateStale`), and the price is then `stale` whatever the commodity's own age. The response states the rate,
   method, date range, day count and source.
9. **Basis**: `direct` — the series price is the price. `index` — the deal price moves by the
   benchmark's naira change since the transaction's start: `procurement × benchmark_now ÷
benchmark_at_start`; the response shows both benchmark points and the change, and the price's
   origin is **`derived`**. A simulated input stays `simulated` whatever the basis.
10. **Per transaction**: price per unit; margin vs procurement and projection; **mark-to-market** of
    the **verified** volume from the latest published report (none until one is published, A3);
    **cover ratio** against outstanding principal; **headroom** (the fall at which the stock stops
    covering the principal); a **−10/−20/−30% sensitivity**; history (12 months or 90 days).
11. **Unavailable is never zero**: no series for the commodity, a unit mismatch, no observations, no
    FX rate, or no benchmark at the start each give `price: null` with a reason and message.
12. **Freshness** is per series cadence: `current` or `stale` with the age in days since the period
    ended. A stale price is still shown, marked.
13. **Exact arithmetic**: values and rates are six-place decimals as bigint; a converted price is carried as an exact fraction and **rounded once, to kobo** (an index price, once, from the exact benchmark ratio); basis points rounded half away from zero. The period-average rate itself is stated to six places and is the rate used. No floating point anywhere on the path.
14. **Visibility**: the catalogue and observations are readable by every signed-in role; a
    transaction's valuation and `GET /v1/market/exposure` follow the transaction's own visibility
    (row-level security plus the shared predicate, ADR-023).

## Alternatives

- **World Bank Pink Sheet as a second commodity source**: monthly xlsx behind a link that changes
  each release; parsing a spreadsheet for one more soybean figure was not worth the fragility.
  Deferred.
- **A paid feed (Bloomberg, Refinitiv, AFEX API)**: needs keys and contracts; the brief rules out
  sign-ups for the assessment.
- **Simulation as a fallback when a fetch fails**: rejected. It would silently put invented numbers
  where a reader expects market data — the failure §4 asks us to handle.
- **Value lithium ore at the metal benchmark**: rejected (≈50× overstatement); the index basis keeps
  the deal's own price level and takes only the market's movement.
- **Spot FX on the day of viewing for a monthly price**: rejected; it mixes the period of the
  commodity price with today's rate. The period average is what the IMF series itself represents.

## Consequences

- Prices, sources, timestamps, freshness, origin, history, margins, exposure and sensitivity are all
  available from the API with their provenance.
- **Deliberately not built** at the time: the adverse-price **alert** (the alert schema requires a
  monitoring report as its origin, and the worker would need to raise alerts across tenants; it is a
  follow-up that needs its own decision); a second commodity source; portal screens (a later session);
  configurable sensitivity steps. _Since built:_ the adverse-price alert (ADR-032) and the market
  screens (S1/session-31). Still not built: a second commodity source and configurable steps.
- Sesame is simulated in this release and labelled as such everywhere; a keyed AFEX or NCX feed would
  replace it with a new market series, not a code change.
- Snapshots age: on a deployment with no network, the recorded prices become `stale` after their
  window, which is the truthful outcome.

## Verification

- `packages/market-data` unit tests: parsers against the recorded real responses and their refusals,
  deterministic simulation, exact decimals, freshness, fetch retries.
- `apps/prudent-worker` unit tests: snapshot only into empty series, never a simulated fallback on
  failure, cadence and backoff.
- `tests/integration/src/market-prices.int.spec.ts`: catalogue equals code; origin required;
  simulated must say so; the origin trigger; append-only; grants for the API and worker roles;
  revisions.
- `tests/e2e/src/market.e2e.spec.ts`: the built worker's snapshot loader and the built API —
  soybeans priced at the recomputed IMF × CBN period average, valued only after a published report;
  lithium derived from the benchmark change; sesame simulated; visibility; a commodity with no series
  answers with a reason, never zero.
- Review fixes, each with a test seen to fail under injection: shutdown stops between series;
  a stale fallback rate marks the price stale; history is requested after 20 days without
  success; a converted price and an index price round once; exposure groups commodity and unit as
  pricing matches them (trimmed, case-insensitive); a missing start rate is `no_fx_rate`, not a
  missing benchmark.
- Injection proofs run this session (each seen to fail, then restored): no period average (e2e);
  recorder never revises (integration); visibility bypassed in the app **and** the database scope
  (e2e; the app bypass alone is caught by row-level security, so both were defeated together);
  snapshot reloaded over data, failure falling back to simulation (worker unit); unverified stock
  counted in exposure, sensitivity sign, index origin (platform unit); the origin trigger made
  permissive (integration).
