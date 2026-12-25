-- Session 21, Workstream A (authentication table isolation) and C (inactive people).
--
-- Before: prudent_app (the role every ordinary API query runs as) held SELECT, INSERT, UPDATE and
-- DELETE on the four Better Auth tables, which have no RLS because sign-in happens before the tenant
-- is known. One injectable query anywhere in the API could therefore read every tenant's password
-- hashes and live session tokens.
--
-- After: the auth tables belong to a separate runtime role, prudent_auth, that only Better Auth's
-- own connection pool uses (AUTH_DATABASE_URL). prudent_app has NO privilege on them. The three
-- things the rest of the API legitimately needs are narrow SECURITY DEFINER functions, each bound
-- to the caller's tenant, returning a boolean, a count or a status word, never a row:
--   prudent_login_exists_in_tenant  invitations: "is this email already a login HERE?"
--   prudent_create_invited_login    invitations: create the login for an invitation accepted in
--                                   THIS transaction (name and email come from the invitation)
--   prudent_revoke_user_sessions /  lifecycle: end a person's / an organization's sessions and
--   prudent_revoke_organization_sessions   unused reset links when access is withdrawn
-- and one for prudent_auth itself:
--   prudent_login_eligible          may this login hold a session or receive a reset link now?
--
-- Deployment sequencing: prudent_auth must be a LOGIN role with a password before the new API
-- starts (infrastructure/docker/postgres/init-roles.sh locally; infrastructure code when deployed).
-- This migration creates it NOLOGIN only if it is missing, like the foundation migration does for
-- the other runtime roles, so the grants below always have a grantee.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prudent_auth') THEN
    CREATE ROLE prudent_auth NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO prudent_auth;

-- 1. The auth tables: prudent_auth gets exactly what Better Auth does with them; prudent_app and
--    prudent_worker get nothing.
REVOKE ALL ON "auth_user", "auth_account", "auth_session", "auth_verification" FROM prudent_app;
REVOKE ALL ON "auth_user", "auth_account", "auth_session", "auth_verification" FROM prudent_worker;
GRANT SELECT, INSERT, UPDATE, DELETE
   ON "auth_user", "auth_account", "auth_session", "auth_verification" TO prudent_auth;

-- 2. Whether a login may hold a session or receive a reset link: its person is active, has an active
--    membership in force today, and that organization is active. Mirrors evaluateMembership() in
--    apps/prudent-platform/src/modules/organizations/domain/membership.ts. Returns a boolean only.
CREATE FUNCTION prudent_login_eligible(p_auth_user_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT p_auth_user_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM auth_user a
      JOIN users u ON u.external_id = a.id::text AND u.tenant_id = a.tenant_id
      JOIN organization_memberships m ON m.user_id = u.id
      JOIN organizations o ON o.id = m.organization_id
     WHERE a.id = p_auth_user_id
       AND u.status = 'active'
       AND m.status = 'active'
       AND (m.effective_from IS NULL OR m.effective_from <= now())
       AND (m.effective_to IS NULL OR m.effective_to > now())
       AND o.status = 'active')
$$;
REVOKE EXECUTE ON FUNCTION prudent_login_eligible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_login_eligible(uuid) TO prudent_auth;

-- 3. Invitations: whether an email is already a login in the CALLER'S tenant, asked by Prudent
--    staff only. Never reveals a login in another tenant, never returns the row.
CREATE FUNCTION prudent_login_exists_in_tenant(p_email text) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF prudent_current_tenant() IS NULL OR prudent_current_org_type() IS DISTINCT FROM 'prudent' THEN
    RAISE EXCEPTION 'prudent_login_exists_in_tenant: Prudent organization scope required'
      USING ERRCODE = '42501';
  END IF;
  IF p_email IS NULL OR length(p_email) > 254 THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM auth_user
                  WHERE email = lower(p_email) AND tenant_id = prudent_current_tenant());
END
$$;
REVOKE EXECUTE ON FUNCTION prudent_login_exists_in_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_login_exists_in_tenant(text) TO prudent_app;

-- 4. Invitations: create the login for an invitation that prudent_accept_invitation() accepted IN
--    THIS TRANSACTION (accepted_at = now(), which is the transaction's start time). The caller
--    supplies only the token hash, the new login's id and an Argon2id hash; name, email and tenant
--    come from the invitation. Returns 'created', 'exists' (the email already has a login anywhere:
--    the caller rolls back) or 'unavailable'.
CREATE FUNCTION prudent_create_invited_login(p_token_hash text, p_auth_user_id uuid, p_password_hash text)
  RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  inv invitations%ROWTYPE;
  created uuid;
BEGIN
  IF prudent_current_tenant() IS NULL THEN
    RAISE EXCEPTION 'prudent_create_invited_login: tenant scope required' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_auth_user_id IS NULL
     OR p_password_hash IS NULL
     OR p_password_hash !~ '^\$argon2id\$v=19\$m=[0-9]{1,7},t=[0-9]{1,3},p=[0-9]{1,3}\$[A-Za-z0-9+/]{11,64}\$[A-Za-z0-9+/]{16,128}$' THEN
    RAISE EXCEPTION 'prudent_create_invited_login: invalid input' USING ERRCODE = '22023';
  END IF;
  SELECT i.* INTO inv
    FROM invitations i JOIN users u ON u.id = i.accepted_user_id
   WHERE i.token_hash = p_token_hash
     AND i.tenant_id = prudent_current_tenant()
     AND i.status = 'accepted'
     AND i.accepted_at = now()
     AND u.external_id = p_auth_user_id::text;
  IF NOT FOUND THEN
    RETURN 'unavailable';
  END IF;
  INSERT INTO auth_user (id, tenant_id, name, email, email_verified)
    VALUES (p_auth_user_id, inv.tenant_id, inv.display_name, inv.email, true)
    ON CONFLICT (email) DO NOTHING
    RETURNING id INTO created;
  IF created IS NULL THEN
    RETURN 'exists';
  END IF;
  INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
    VALUES (gen_random_uuid(), p_auth_user_id, p_auth_user_id::text, 'credential', p_password_hash);
  RETURN 'created';
END
$$;
REVOKE EXECUTE ON FUNCTION prudent_create_invited_login(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_create_invited_login(text, uuid, text) TO prudent_app;

-- 5. Lifecycle: when access is withdrawn, end the person's sessions AND their unused reset links
--    (a reset token's `value` is the login id). Prudent staff only, the caller's tenant only.
--    Returns the number of sessions ended.
CREATE FUNCTION prudent_revoke_user_sessions(p_user_id uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  login uuid;
  ended integer;
BEGIN
  IF prudent_current_tenant() IS NULL OR prudent_current_org_type() IS DISTINCT FROM 'prudent' THEN
    RAISE EXCEPTION 'prudent_revoke_user_sessions: Prudent organization scope required'
      USING ERRCODE = '42501';
  END IF;
  SELECT a.id INTO login
    FROM users u JOIN auth_user a ON a.id::text = u.external_id AND a.tenant_id = u.tenant_id
   WHERE u.id = p_user_id AND u.tenant_id = prudent_current_tenant();
  IF login IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM auth_verification WHERE value = login::text;
  DELETE FROM auth_session WHERE user_id = login;
  GET DIAGNOSTICS ended = ROW_COUNT;
  RETURN ended;
END
$$;
REVOKE EXECUTE ON FUNCTION prudent_revoke_user_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_revoke_user_sessions(uuid) TO prudent_app;

CREATE FUNCTION prudent_revoke_organization_sessions(p_organization_id uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  ended integer;
BEGIN
  IF prudent_current_tenant() IS NULL OR prudent_current_org_type() IS DISTINCT FROM 'prudent' THEN
    RAISE EXCEPTION 'prudent_revoke_organization_sessions: Prudent organization scope required'
      USING ERRCODE = '42501';
  END IF;
  DELETE FROM auth_verification v
   USING organization_memberships m, users u, auth_user a
   WHERE m.organization_id = p_organization_id AND m.tenant_id = prudent_current_tenant()
     AND u.id = m.user_id AND a.id::text = u.external_id AND a.tenant_id = u.tenant_id
     AND v.value = a.id::text;
  DELETE FROM auth_session s
   USING organization_memberships m, users u, auth_user a
   WHERE m.organization_id = p_organization_id AND m.tenant_id = prudent_current_tenant()
     AND u.id = m.user_id AND a.id::text = u.external_id AND a.tenant_id = u.tenant_id
     AND s.user_id = a.id;
  GET DIAGNOSTICS ended = ROW_COUNT;
  RETURN ended;
END
$$;
REVOKE EXECUTE ON FUNCTION prudent_revoke_organization_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_revoke_organization_sessions(uuid) TO prudent_app;

COMMIT;
