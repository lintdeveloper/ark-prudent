-- S1/session-12 (ADR-028): commodity and exchange-rate prices. GLOBAL reference data: no tenant,
-- no row-level security; the app may only read, the worker records observations and fetch status.
-- Tables, keys and indexes are generated from schema.prisma; the rules after them are by hand.

-- CreateTable
CREATE TABLE "price_series" (
    "code" VARCHAR(60) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "commodity" VARCHAR(60) NOT NULL,
    "description" TEXT NOT NULL,
    "source" VARCHAR(20) NOT NULL,
    "source_name" VARCHAR(120) NOT NULL,
    "source_url" TEXT NOT NULL,
    "licence_note" TEXT NOT NULL,
    "origin" VARCHAR(12) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "unit" VARCHAR(20) NOT NULL,
    "cadence" VARCHAR(10) NOT NULL,
    "stale_after_days" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL,
    "basis" VARCHAR(10) NOT NULL,
    "basis_note" TEXT NOT NULL,
    "last_attempt_at" TIMESTAMPTZ(3),
    "last_success_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "price_series_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "price_observations" (
    "id" UUID NOT NULL,
    "series_code" VARCHAR(60) NOT NULL,
    "period" DATE NOT NULL,
    "value" DECIMAL(20,6) NOT NULL,
    "revision" INTEGER NOT NULL,
    "retrieved_at" TIMESTAMPTZ(3) NOT NULL,
    "retrieved_from" VARCHAR(10) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_observations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "price_observations_series_code_period_idx" ON "price_observations"("series_code", "period" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "price_observations_series_code_period_revision_key" ON "price_observations"("series_code", "period", "revision");

-- AddForeignKey
ALTER TABLE "price_observations" ADD CONSTRAINT "price_observations_series_code_fkey" FOREIGN KEY ("series_code") REFERENCES "price_series"("code") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------
-- Rules
-- ------------------------------------------------------------------------------------------
ALTER TABLE "price_series"
  ADD CONSTRAINT "price_series_kind" CHECK ("kind" IN ('commodity', 'fx')),
  ADD CONSTRAINT "price_series_origin" CHECK ("origin" IN ('market', 'simulated')),
  ADD CONSTRAINT "price_series_cadence" CHECK ("cadence" IN ('daily', 'monthly')),
  ADD CONSTRAINT "price_series_basis" CHECK ("basis" IN ('direct', 'index')),
  ADD CONSTRAINT "price_series_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "price_series_stale_after" CHECK ("stale_after_days" > 0),
  ADD CONSTRAINT "price_series_failures" CHECK ("consecutive_failures" >= 0),
  -- A simulated series says so in its own words, so no screen can show one without the label.
  ADD CONSTRAINT "price_series_simulated_says_so" CHECK ("origin" <> 'simulated' OR "description" LIKE 'SIMULATED%');

ALTER TABLE "price_observations"
  ADD CONSTRAINT "price_observations_value" CHECK ("value" >= 0),
  ADD CONSTRAINT "price_observations_revision" CHECK ("revision" >= 1),
  ADD CONSTRAINT "price_observations_from" CHECK ("retrieved_from" IN ('live', 'snapshot', 'generated'));

-- A generated (simulated) value belongs to a simulated series and nothing else; a simulated series
-- takes nothing else. A simulation can therefore never stand in for a market price.
CREATE FUNCTION prudent_guard_price_observation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  series_origin text;
BEGIN
  SELECT origin INTO series_origin FROM price_series WHERE code = NEW.series_code;
  IF (series_origin = 'simulated') IS DISTINCT FROM (NEW.retrieved_from = 'generated') THEN
    RAISE EXCEPTION 'a % series cannot take a % value', series_origin, NEW.retrieved_from
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER price_observations_guard
  BEFORE INSERT ON "price_observations"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_price_observation();
CREATE TRIGGER price_observations_append_only
  BEFORE UPDATE OR DELETE ON "price_observations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER price_observations_no_truncate
  BEFORE TRUNCATE ON "price_observations"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- ------------------------------------------------------------------------------------------
-- Access: read for the app; the worker records observations and its own fetch status, nothing else.
-- ------------------------------------------------------------------------------------------
GRANT SELECT ON "price_series", "price_observations" TO prudent_app, prudent_worker;
GRANT INSERT ON "price_observations" TO prudent_worker;
GRANT UPDATE ("last_attempt_at", "last_success_at", "last_error", "consecutive_failures")
  ON "price_series" TO prudent_worker;

-- ------------------------------------------------------------------------------------------
-- The catalogue, generated from @ark-prudent/market-data's SERIES (a test keeps them equal).
-- ------------------------------------------------------------------------------------------
INSERT INTO "price_series" ("code", "kind", "commodity", "description", "source", "source_name", "source_url", "licence_note", "origin", "currency", "unit", "cadence", "stale_after_days", "priority", "basis", "basis_note") VALUES
  ('imf-soybeans', 'commodity', 'Soybeans', 'Soybeans, U.S. No. 2 yellow, Chicago futures, first contract forward (IMF PCPS PSOYB), monthly average', 'imf', 'International Monetary Fund, Primary Commodity Price System', 'https://data.imf.org/en/datasets/IMF.RES:PCPS', 'IMF Primary Commodity Prices; reuse with attribution to the IMF.', 'market', 'USD', 'tonne', 'monthly', 45, 1, 'direct', 'The international price, converted to naira at the Central Bank of Nigeria rate for the same month.'),
  ('imf-lithium', 'commodity', 'Lithium', 'Lithium, 99% battery grade, global benchmark (IMF PCPS PLITH), monthly average', 'imf', 'International Monetary Fund, Primary Commodity Price System', 'https://data.imf.org/en/datasets/IMF.RES:PCPS', 'IMF Primary Commodity Prices; reuse with attribution to the IMF.', 'market', 'USD', 'tonne', 'monthly', 45, 1, 'index', 'Derived: the benchmark is refined battery-grade lithium, not the ore traded here, so the deal price moves by the benchmark’s change in naira since the transaction started.'),
  ('sim-sesame-ng', 'commodity', 'Sesame', 'SIMULATED. No free sesame price feed exists. A seeded random walk anchored at ₦1,460,000 per tonne, the midpoint of the Nigeria Commodity Exchange ticker (₦1,320–1,600 per kg, read 25 Dec 2026).', 'simulation', 'Simulation (Prudent)', 'https://ncx.com.ng', 'Generated by Prudent; not market data. The anchor is a reading of a public ticker, not a licensed feed.', 'simulated', 'NGN', 'tonne', 'daily', 2, 1, 'direct', 'A simulated naira price per tonne; shown for illustration only.'),
  ('cbn-usd-ngn', 'fx', 'USD', 'US dollar to naira, Central Bank of Nigeria official central rate', 'cbn', 'Central Bank of Nigeria', 'https://www.cbn.gov.ng/rates/ExchRateByCurrency.html', 'Published by the Central Bank of Nigeria.', 'market', 'NGN', 'USD', 'daily', 4, 1, 'direct', 'Official rate.'),
  ('oer-usd-ngn', 'fx', 'USD', 'US dollar to naira, open.er-api.com daily reference rate (fallback)', 'open-er-api', 'ExchangeRate-API (open access)', 'https://www.exchangerate-api.com', 'Rates by ExchangeRate-API, open access with attribution.', 'market', 'NGN', 'USD', 'daily', 4, 2, 'direct', 'Fallback when the official rate is unavailable.');
