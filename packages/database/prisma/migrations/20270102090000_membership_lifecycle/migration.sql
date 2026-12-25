-- ADR-032: Prudent suspends, reactivates and ends memberships and changes roles. Until now only
-- row-level security stood between an update and a membership; these rules hold for every writer.
BEGIN;

ALTER TABLE organization_memberships
  ADD COLUMN status_reason TEXT,
  ADD COLUMN status_changed_at TIMESTAMPTZ(6),
  ADD COLUMN status_changed_by_user_id UUID REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE organization_memberships ADD CONSTRAINT organization_memberships_status_change_fields CHECK (
  (status_changed_at IS NULL) = (status_changed_by_user_id IS NULL)
  AND (status_changed_at IS NULL) = (status_reason IS NULL)
  AND (status_reason IS NULL OR length(btrim(status_reason)) BETWEEN 1 AND 1000)
  AND (status <> 'ended' OR effective_to IS NOT NULL)
);

CREATE FUNCTION prudent_guard_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  others INT;
BEGIN
  IF (NEW.id, NEW.tenant_id, NEW.user_id, NEW.organization_id, NEW.organization_type, NEW.effective_from, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.user_id, OLD.organization_id, OLD.organization_type, OLD.effective_from, OLD.created_at) THEN
    RAISE EXCEPTION 'a membership''s person, organization and start never change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'organization_memberships_identity';
  END IF;
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'an ended membership never changes; invite the person again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organization_memberships_ended_is_final';
  END IF;
  IF NOT ((OLD.status, NEW.status) IN (
      ('active', 'active'), ('suspended', 'suspended'), ('active', 'suspended'), ('suspended', 'active'),
      ('active', 'ended'), ('suspended', 'ended'))) THEN
    RAISE EXCEPTION 'a membership cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  -- Ending closes the window now (or at its start, if it had not begun).
  IF NEW.status = 'ended' THEN
    NEW.effective_to := greatest(now(), NEW.effective_from + interval '1 microsecond');
  ELSIF NEW.effective_to IS DISTINCT FROM OLD.effective_to THEN
    RAISE EXCEPTION 'a membership''s window closes only by ending it' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;

  -- The tenant always keeps an administrator who can act: removing the last active one would leave
  -- nobody able to manage people. The tenant's administrators are locked so two of them cannot each
  -- remove the other at once.
  IF OLD.role = 'prudent_admin' AND OLD.status = 'active'
     AND (NEW.role <> 'prudent_admin' OR NEW.status <> 'active') THEN
    PERFORM 1 FROM organization_memberships
      WHERE tenant_id = NEW.tenant_id AND role = 'prudent_admin' ORDER BY id FOR UPDATE;
    SELECT count(*) INTO others FROM organization_memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = NEW.tenant_id AND m.id <> NEW.id AND m.role = 'prudent_admin'
       AND m.status = 'active' AND u.status = 'active'
       AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now());
    IF others = 0 THEN
      RAISE EXCEPTION 'the last active Prudent administrator cannot be removed or demoted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'organization_memberships_last_admin';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER organization_memberships_guard BEFORE UPDATE ON organization_memberships
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_membership();

COMMIT;
