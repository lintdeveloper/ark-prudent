-- S1/session-7: an organization's category is its `type`, with lowercase values (prudent, investor,
-- investee), replacing `kind` with uppercase values. Stripe, Paystack and GitHub name a category
-- `type`; `kind` reads as the resource's own type (Kubernetes, Google APIs). Lowercase matches the
-- role and error-code values beside it.
--
-- Postgres follows a column RENAME into indexes, foreign keys, CHECKs and policies, but not into
-- literals or function bodies, so every 'PRUDENT' / 'INVESTOR' / 'INVESTEE' is rewritten below. The
-- policy and function texts were taken from the live catalogue (which reflects every earlier
-- migration), not from the original files.

-- 1. The acting organization's category. It was executable by PUBLIC, unlike every other helper here.
ALTER FUNCTION prudent_current_org_kind() RENAME TO prudent_current_org_type;
REVOKE ALL ON FUNCTION prudent_current_org_type() FROM PUBLIC;

-- 2. Checks that name the old values come off before the values change.
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_kind_check";
ALTER TABLE "organization_memberships" DROP CONSTRAINT "organization_memberships_role_fits_kind";
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_investee_kind";
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_investor_kind";
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_role_fits_kind";

-- 3. New values. The composite foreign keys are ON UPDATE CASCADE, so this one statement carries the
--    value into memberships, transactions and invitations.
UPDATE "organizations" SET "kind" = lower("kind");

-- 4. Columns, defaults, and the names derived from them.
ALTER TABLE "organizations" RENAME COLUMN "kind" TO "type";
ALTER TABLE "organization_memberships" RENAME COLUMN "organization_kind" TO "organization_type";
ALTER TABLE "transactions" RENAME COLUMN "investee_org_kind" TO "investee_org_type";
ALTER TABLE "transactions" RENAME COLUMN "investor_org_kind" TO "investor_org_type";
ALTER TABLE "invitations" RENAME COLUMN "organization_kind" TO "organization_type";
ALTER TABLE "transactions" ALTER COLUMN "investee_org_type" SET DEFAULT 'investee';
ALTER TABLE "transactions" ALTER COLUMN "investor_org_type" SET DEFAULT 'investor';

ALTER INDEX "organizations_id_kind_key" RENAME TO "organizations_id_type_key";
ALTER TABLE "organization_memberships" RENAME CONSTRAINT "organization_memberships_organization_id_organization_kind_fkey"
  TO "organization_memberships_organization_id_organization_type_fkey";
ALTER TABLE "transactions" RENAME CONSTRAINT "transactions_investee_org_id_investee_org_kind_fkey"
  TO "transactions_investee_org_id_investee_org_type_fkey";
ALTER TABLE "transactions" RENAME CONSTRAINT "transactions_investor_org_id_investor_org_kind_fkey"
  TO "transactions_investor_org_id_investor_org_type_fkey";
ALTER TABLE "invitations" RENAME CONSTRAINT "invitations_organization_id_organization_kind_fkey"
  TO "invitations_organization_id_organization_type_fkey";

-- 5. The same rules, on the new values.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_type_check"
  CHECK ("type" IN ('prudent', 'investor', 'investee'));
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_role_fits_type" CHECK (
  ("organization_type" = 'prudent' AND "role" IN ('prudent_admin', 'prudent_analyst', 'prudent_verifier'))
  OR ("organization_type" = 'investor' AND "role" = 'investor')
  OR ("organization_type" = 'investee' AND "role" = 'investee'));
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investee_type" CHECK ("investee_org_type" = 'investee');
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investor_type" CHECK ("investor_org_type" = 'investor');
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_fits_type" CHECK (
  ("organization_type" = 'prudent' AND "role" IN ('prudent_admin', 'prudent_analyst', 'prudent_verifier'))
  OR ("organization_type" = 'investor' AND "role" = 'investor')
  OR ("organization_type" = 'investee' AND "role" = 'investee'));

-- 6. Function bodies.
CREATE OR REPLACE FUNCTION prudent_current_org_type() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT "type" FROM organizations
         WHERE id = prudent_current_org() AND tenant_id = prudent_current_tenant() AND status = 'active' $$;

CREATE OR REPLACE FUNCTION public.prudent_guard_access_grant_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  outstanding bigint;
BEGIN
  IF NEW.transaction_id <> OLD.transaction_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.investee_org_id <> OLD.investee_org_id OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.agreement_reference <> OLD.agreement_reference OR NEW.effective_from <> OLD.effective_from
     OR NEW.created_by_user_id <> OLD.created_by_user_id THEN
    RAISE EXCEPTION 'an access grant''s parties and agreement cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_terms_immutable';
  END IF;
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'an ended access grant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_is_final';
  END IF;
  IF NEW.status = 'active' AND NEW.effective_to IS NOT NULL
     AND (OLD.effective_to IS NULL OR NEW.effective_to < OLD.effective_to) THEN
    RAISE EXCEPTION 'investor access ends by ending the grant (who, when, why), not by shortening its window'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_end_by_status';
  END IF;
  IF NEW.status = 'ended' THEN
    SELECT t.capital_deployed_kobo - COALESCE((SELECT SUM(r.amount_kobo) FROM principal_repayments r
                                                WHERE r.transaction_id = t.id), 0)
      INTO outstanding
      FROM transactions t WHERE t.id = NEW.transaction_id FOR UPDATE;
    IF outstanding IS NULL OR outstanding > 0 THEN
      RAISE EXCEPTION 'investor access cannot end while principal is outstanding'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_obligation_open';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM organization_memberships m
           JOIN users u ON u.id = m.user_id
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.user_id = NEW.ended_by_user_id AND m.tenant_id = NEW.tenant_id
            AND m.organization_type = 'prudent' AND m.status = 'active'
            AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
            AND u.status = 'active' AND o.status = 'active') THEN
      RAISE EXCEPTION 'only active Prudent staff of this workspace can end investor access'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_by_prudent';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.prudent_accept_invitation(p_token_hash text, p_auth_user_id uuid, p_email text)
 RETURNS TABLE(invitation_id uuid, tenant_id uuid, user_id uuid, membership_id uuid, organization_id uuid, role character varying)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  inv invitations%ROWTYPE;
  new_user uuid := gen_random_uuid();
  new_membership uuid := gen_random_uuid();
BEGIN
  SELECT * INTO inv FROM invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR inv.status <> 'pending' OR inv.expires_at <= now() OR inv.email <> lower(p_email) THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = inv.organization_id AND o.status = 'active') THEN
    RETURN;
  END IF;
  INSERT INTO users (id, tenant_id, external_id, display_name, email, status)
    VALUES (new_user, inv.tenant_id, p_auth_user_id::text, inv.display_name, inv.email, 'active');
  INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_type, role, status)
    VALUES (new_membership, inv.tenant_id, new_user, inv.organization_id, inv.organization_type, inv.role, 'active');
  UPDATE invitations
     SET status = 'accepted', accepted_user_id = new_user, accepted_at = now(), updated_at = now()
   WHERE id = inv.id;
  RETURN QUERY SELECT inv.id, inv.tenant_id, new_user, new_membership, inv.organization_id, inv.role;
END
$function$;

-- Its result column is renamed, which CREATE OR REPLACE cannot do.
DROP FUNCTION prudent_invitation_preview(text);
CREATE FUNCTION public.prudent_invitation_preview(p_token_hash text)
 RETURNS TABLE(invitation_id uuid, tenant_id uuid, email character varying, display_name character varying, organization_name character varying, organization_type character varying, role character varying, expires_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT i.id, i.tenant_id, i.email, i.display_name, o.name, i.organization_type, i.role, i.expires_at
      FROM invitations i JOIN organizations o ON o.id = i.organization_id
     WHERE i.token_hash = p_token_hash AND i.status = 'pending' AND i.expires_at > now()
       AND o.status = 'active'
  $function$;
REVOKE ALL ON FUNCTION prudent_invitation_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_invitation_preview(text) TO prudent_app;

-- 7. Policies: the same predicates on the new values.
ALTER POLICY prudent_insert ON invitations
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_update ON invitations
  USING (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_insert ON organization_memberships
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_update ON organization_memberships
  USING (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_insert ON organizations
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_update ON organizations
  USING (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY record_access ON principal_repayments
  USING (((tenant_id = prudent_current_tenant()) AND (EXISTS ( SELECT 1
   FROM transactions t
  WHERE (t.id = principal_repayments.transaction_id)))))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY record_access ON transaction_access_grants
  USING (((tenant_id = prudent_current_tenant()) AND ((prudent_current_org_type() = 'prudent'::text) OR (investor_org_id = prudent_current_org()) OR (investee_org_id = prudent_current_org()))))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY record_access ON transactions
  USING (((tenant_id = prudent_current_tenant()) AND ((prudent_current_org_type() = 'prudent'::text) OR ((investee_org_id = prudent_current_org()) AND (prudent_current_org_type() = 'investee'::text)) OR ((prudent_current_org_type() = 'investor'::text) AND (EXISTS ( SELECT 1
   FROM transaction_access_grants g
  WHERE ((g.transaction_id = transactions.id) AND (g.investor_org_id = prudent_current_org()) AND ((g.status)::text = 'active'::text) AND (g.effective_from <= now()) AND ((g.effective_to IS NULL) OR (g.effective_to > now())))))))))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_insert ON users
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
ALTER POLICY prudent_update ON users
  USING (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)))
  WITH CHECK (((tenant_id = prudent_current_tenant()) AND (prudent_current_org_type() = 'prudent'::text)));
