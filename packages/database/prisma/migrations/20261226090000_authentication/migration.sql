-- S1/session-6 · ADR-013, ADR-018: authentication (Better Auth, in our database), invitations, rate limits.

-- ── Better Auth's four tables ───────────────────────────────────────────────────────────────────
-- Global, not per tenant: at sign-in the tenant is not known yet. Only prudent_app may touch them;
-- the worker gets nothing. No endpoint returns their rows. Column names are mapped in the API's
-- Better Auth configuration (snake_case), and ids are UUIDs (advanced.database.generateId = "uuid").
CREATE TABLE "auth_user" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_user_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "auth_user_email_lowercase" CHECK ("email" = lower("email"))
);
CREATE UNIQUE INDEX "auth_user_email_key" ON "auth_user"("email");
CREATE INDEX "auth_user_tenant_id_idx" ON "auth_user"("tenant_id");
ALTER TABLE "auth_user" ADD CONSTRAINT "auth_user_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "auth_session" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token" VARCHAR(255) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "ip_address" VARCHAR(64),
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_session_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_session_token_key" ON "auth_session"("token");
CREATE INDEX "auth_session_user_id_idx" ON "auth_session"("user_id");
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "auth_account" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" VARCHAR(255) NOT NULL,
    "provider_id" VARCHAR(64) NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMPTZ(6),
    "refresh_token_expires_at" TIMESTAMPTZ(6),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_account_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_account_provider_id_account_id_key" ON "auth_account"("provider_id", "account_id");
CREATE INDEX "auth_account_user_id_idx" ON "auth_account"("user_id");
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Password-reset tokens. Better Auth stores them hashed (verification.storeIdentifier = "hashed").
CREATE TABLE "auth_verification" (
    "id" UUID NOT NULL,
    "identifier" VARCHAR(255) NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_verification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auth_verification_identifier_idx" ON "auth_verification"("identifier");

GRANT SELECT, INSERT, UPDATE, DELETE ON "auth_user", "auth_session", "auth_account", "auth_verification" TO prudent_app;

-- ── Our users ↔ auth accounts ───────────────────────────────────────────────────────────────────
-- users.email already exists (nullable). One user per email per tenant, so an invitation can tell
-- "already a member" from "new person".
CREATE UNIQUE INDEX "users_tenant_id_email_key" ON "users"("tenant_id", "email") WHERE "email" IS NOT NULL;

-- ── Invitations ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "organization_id" UUID NOT NULL,
    "organization_kind" VARCHAR(10) NOT NULL,
    "role" VARCHAR(30) NOT NULL,
    -- SHA-256 (hex) of the 32-byte link token. The token itself is never stored here.
    "token_hash" CHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "invited_by_user_id" UUID NOT NULL,
    "accepted_user_id" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_by_user_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invitations_email_lowercase" CHECK ("email" = lower("email")),
    CONSTRAINT "invitations_status_check" CHECK ("status" IN ('pending', 'accepted', 'revoked')),
    -- The same rule as memberships: a role only inside an organization of the matching kind.
    CONSTRAINT "invitations_role_fits_kind" CHECK (
      ("organization_kind" = 'PRUDENT' AND "role" IN ('prudent_admin', 'prudent_analyst', 'prudent_verifier'))
      OR ("organization_kind" = 'INVESTOR' AND "role" = 'investor')
      OR ("organization_kind" = 'INVESTEE' AND "role" = 'investee')),
    -- A status and its who/when columns always agree.
    CONSTRAINT "invitations_status_recorded" CHECK (
      ("status" = 'pending' AND "accepted_user_id" IS NULL AND "accepted_at" IS NULL
         AND "revoked_by_user_id" IS NULL AND "revoked_at" IS NULL)
      OR ("status" = 'accepted' AND "accepted_user_id" IS NOT NULL AND "accepted_at" IS NOT NULL
         AND "revoked_by_user_id" IS NULL AND "revoked_at" IS NULL)
      OR ("status" = 'revoked' AND "revoked_by_user_id" IS NOT NULL AND "revoked_at" IS NOT NULL
         AND "accepted_user_id" IS NULL AND "accepted_at" IS NULL))
);
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");
-- At most one pending invitation per person per workspace; an expired one is re-sent, not duplicated.
CREATE UNIQUE INDEX "invitations_one_pending_per_email" ON "invitations"("tenant_id", "email") WHERE "status" = 'pending';
CREATE INDEX "invitations_tenant_id_status_idx" ON "invitations"("tenant_id", "status", "created_at");
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organization_kind_fkey" FOREIGN KEY ("organization_id", "organization_kind") REFERENCES "organizations"("id", "kind") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_user_id_fkey" FOREIGN KEY ("accepted_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_revoked_by_user_id_fkey" FOREIGN KEY ("revoked_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE ON "invitations" TO prudent_app;
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
-- Read within the tenant; write only from a Prudent organization context (like the directory tables).
CREATE POLICY tenant_read ON "invitations" FOR SELECT TO prudent_app USING ("tenant_id" = prudent_current_tenant());
CREATE POLICY prudent_insert ON "invitations" FOR INSERT TO prudent_app
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');
CREATE POLICY prudent_update ON "invitations" FOR UPDATE TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT')
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

-- The ONLY path by which someone outside Prudent's context gains a user and a membership: by
-- presenting the hash of a pending, unexpired invitation's token. SECURITY DEFINER (owned by the
-- migration role, which RLS does not restrict) so the invitee needs no organization context; every
-- check the policies would have made is made here instead, on the locked invitation row. Returns no
-- row when the invitation cannot be used, so the caller answers one indistinguishable 410.
CREATE FUNCTION prudent_invitation_preview(p_token_hash text)
  RETURNS TABLE ("invitation_id" uuid, "tenant_id" uuid, "email" varchar, "display_name" varchar,
                 "organization_name" varchar, "organization_kind" varchar, "role" varchar,
                 "expires_at" timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT i.id, i.tenant_id, i.email, i.display_name, o.name, i.organization_kind, i.role, i.expires_at
      FROM invitations i JOIN organizations o ON o.id = i.organization_id
     WHERE i.token_hash = p_token_hash AND i.status = 'pending' AND i.expires_at > now()
       AND o.status = 'active'
  $$;

CREATE FUNCTION prudent_accept_invitation(p_token_hash text, p_auth_user_id uuid, p_email text)
  RETURNS TABLE ("invitation_id" uuid, "tenant_id" uuid, "user_id" uuid, "membership_id" uuid,
                 "organization_id" uuid, "role" varchar)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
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
  INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_kind, role, status)
    VALUES (new_membership, inv.tenant_id, new_user, inv.organization_id, inv.organization_kind, inv.role, 'active');
  UPDATE invitations
     SET status = 'accepted', accepted_user_id = new_user, accepted_at = now(), updated_at = now()
   WHERE id = inv.id;
  RETURN QUERY SELECT inv.id, inv.tenant_id, new_user, new_membership, inv.organization_id, inv.role;
END
$$;

REVOKE ALL ON FUNCTION prudent_invitation_preview(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION prudent_accept_invitation(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_invitation_preview(text) TO prudent_app;
GRANT EXECUTE ON FUNCTION prudent_accept_invitation(text, uuid, text) TO prudent_app;

-- ── Rate limits ─────────────────────────────────────────────────────────────────────────────────
-- Fixed-window counters for the public auth endpoints (ADR-013 §9). In the database, not in process
-- memory, so a limit holds across API instances and restarts. Keys never contain a raw email: they
-- carry its SHA-256.
CREATE TABLE "rate_limit_buckets" (
    "key" VARCHAR(200) NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "hits" INTEGER NOT NULL,
    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "rate_limit_buckets_hits_positive" CHECK ("hits" > 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limit_buckets" TO prudent_app;
