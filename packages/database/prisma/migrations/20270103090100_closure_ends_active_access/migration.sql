-- Correct the commit-time closure check (ADR-033). It required a grant ended BY the closure, so a
-- transaction whose grant had already been ended some other way could never close, while the
-- application closes it and ends nothing. What closure must guarantee is that no ACTIVE grant
-- survives it; how a grant ended is checked where it ends (`access_grants_closure_kind`).
CREATE OR REPLACE FUNCTION prudent_require_closure_ends_access() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM transaction_access_grants WHERE transaction_id = NEW.id AND status = 'active') THEN
    RAISE EXCEPTION 'closing a transaction ends its investor access in the same transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closure_ends_access';
  END IF;
  RETURN NULL;
END
$$;
