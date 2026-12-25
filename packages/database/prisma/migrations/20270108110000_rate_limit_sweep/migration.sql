-- Session 21, Workstream F: expired rate-limit buckets are removed, a bounded batch at a time.
--
-- rate_limit_buckets gains one row per key it has ever seen (an IP, a hashed email) and nothing
-- removed them. Retention: a bucket whose window started more than 24 hours ago is dead: the
-- longest window in use is one hour (RATE_LIMITS in rate-limiter.service.ts, which a unit test
-- holds below this retention), and a hit on a dead bucket restarts its window anyway.
--
-- The sweep is a SECURITY DEFINER function that only the worker may execute; the worker has no
-- privilege on the table itself. Each call deletes at most p_limit rows (1..5000), chosen through
-- the new index, and skips rows another transaction holds, so it never waits on a sign-in that is
-- updating its bucket and two workers running it at once divide the rows between them. The outer
-- DELETE repeats the age test: a bucket refreshed after the inner SELECT saw it is not deleted.

BEGIN;

CREATE INDEX rate_limit_buckets_window_start_idx ON "rate_limit_buckets" ("window_start");

CREATE FUNCTION prudent_sweep_rate_limit_buckets(p_limit integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'prudent_sweep_rate_limit_buckets: limit must be between 1 and 5000'
      USING ERRCODE = '22023';
  END IF;
  DELETE FROM rate_limit_buckets
   WHERE key IN (SELECT key FROM rate_limit_buckets
                  WHERE window_start < now() - interval '24 hours'
                  ORDER BY window_start
                  LIMIT p_limit
                  FOR UPDATE SKIP LOCKED)
     AND window_start < now() - interval '24 hours';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;
REVOKE EXECUTE ON FUNCTION prudent_sweep_rate_limit_buckets(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_sweep_rate_limit_buckets(integer) TO prudent_worker;

COMMIT;
