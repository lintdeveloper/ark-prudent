-- S1/session-42 (ARK-37, ADR-041): risk alerts by email, opt-in per person.
--
-- 1. notification_preferences: one row per person who has ever chosen. No row means the default,
--    which is OFF: nobody is emailed until they turn it on themselves (the deployed demo's seeded
--    accounts sit on a domain that does not exist, and every send to them would bounce).
-- 2. A person reads and writes ONLY their own row. The API names the person transaction-locally in
--    app.user_id, the same way it names the organization in app.organization_id (ADR-023), so a
--    forgotten setting shows nothing.
-- 3. prudent_alert_email_subscribers(): who has opted in, among the tenant's people who could sign in
--    today. The API cannot read other people's preferences (2), so it asks this SECURITY DEFINER
--    function, executable by the API role only. It returns candidates, NOT recipients: the API then
--    asks the risk_alerts policy itself, as each candidate's organization, whether that organization
--    can read the alert, and emails only those that can (ADR-041).

BEGIN;

CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "alert_emails" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);

ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The person belongs to the row's tenant (the same guard every other reference has).
CREATE TRIGGER notification_preferences_same_tenant BEFORE INSERT OR UPDATE ON "notification_preferences"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('user_id', 'users');

-- The acting person, transaction-local; NULL when the API has not named one.
CREATE FUNCTION prudent_current_user() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;
REVOKE ALL ON FUNCTION prudent_current_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_current_user() TO prudent_app;

ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_preference ON "notification_preferences" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND "user_id" = prudent_current_user())
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND "user_id" = prudent_current_user());
GRANT SELECT, INSERT, UPDATE ON "notification_preferences" TO prudent_app;

-- Opted-in people of the current tenant who could sign in now: an active user with an email, and
-- an active membership in effect (the same tests as MembershipService). Whether their
-- organization is active, and whether it may read a given alert, is NOT decided here: the API asks
-- the risk_alerts policy for that, so there is one definition of who sees an alert.
CREATE FUNCTION prudent_alert_email_subscribers()
  RETURNS TABLE (user_id uuid, organization_id uuid, email text, display_name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT u.id, m.organization_id, u.email::text, u.display_name::text
      FROM notification_preferences p
      JOIN users u ON u.id = p.user_id AND u.tenant_id = p.tenant_id
      JOIN organization_memberships m ON m.user_id = u.id AND m.tenant_id = u.tenant_id
     WHERE p.tenant_id = prudent_current_tenant()
       AND p.alert_emails
       AND u.status = 'active' AND u.email IS NOT NULL
       AND m.status = 'active' AND m.effective_from <= now()
       AND (m.effective_to IS NULL OR m.effective_to > now())
     ORDER BY m.organization_id, u.id
  $$;
REVOKE ALL ON FUNCTION prudent_alert_email_subscribers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_alert_email_subscribers() TO prudent_app;

COMMIT;
