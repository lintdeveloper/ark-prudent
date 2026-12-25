-- S1/session-21, Workstream F (correction). The sweep in 20270108110000 put its bounded,
-- SKIP LOCKED selection in `WHERE key IN (SELECT … LIMIT p_limit FOR UPDATE SKIP LOCKED)`. The
-- planner may run that as a nested-loop semi-join that RE-SCANS the subquery for every outer row,
-- so one call deleted every expired bucket regardless of p_limit (observed: sweep(2) removed 5).
-- A CTE is evaluated exactly once, so the batch is chosen once and the bound holds whatever plan
-- is used. Same signature, owner, search_path and grants; only the body changes.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.prudent_sweep_rate_limit_buckets(integer)') IS NULL THEN
    RAISE EXCEPTION 'pre-flight: prudent_sweep_rate_limit_buckets(integer) must exist (20270108110000)';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION prudent_sweep_rate_limit_buckets(p_limit integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'prudent_sweep_rate_limit_buckets: limit must be between 1 and 5000'
      USING ERRCODE = '22023';
  END IF;
  WITH batch AS MATERIALIZED (
    SELECT key FROM rate_limit_buckets
     WHERE window_start < now() - interval '24 hours'
     ORDER BY window_start
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM rate_limit_buckets b
   USING batch
   WHERE b.key = batch.key
     AND b.window_start < now() - interval '24 hours';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;

-- CREATE OR REPLACE keeps the existing ACL; restate it so this file is correct on its own.
REVOKE ALL ON FUNCTION prudent_sweep_rate_limit_buckets(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_sweep_rate_limit_buckets(integer) TO prudent_worker;

COMMIT;
