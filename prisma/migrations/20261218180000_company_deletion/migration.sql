-- Deleting a company on request (MVP-I5): the role app_purge of docs/multi-tenancy.md. Only the purge job has a login
-- for it. It deletes rows of the company of the transaction, and only while that company is in `purging`. It reads no
-- content: it may read `tenant_id` and the columns that tell which rows of the history stay. Prisma cannot express
-- roles and policies, so they are written by hand.

DO $$ BEGIN CREATE ROLE app_purge NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO app_purge;

-- The purge reads the status of its own company, nothing else of it.
CREATE POLICY purge_own_tenant ON tenant FOR SELECT TO app_purge USING (id = app_tenant_id());
GRANT SELECT (id, status) ON tenant TO app_purge;

-- The company of the open transaction while it is in `purging`, otherwise null. A wrong query of the purge then
-- matches no row.
CREATE FUNCTION app_purging_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM tenant WHERE id = app_tenant_id() AND status = 'purging' $$;

-- Lets app_purge delete the rows of a company table while the company is in `purging`.
CREATE FUNCTION apply_purge_policy(t regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE POLICY purge_in_purging ON %s TO app_purge USING (tenant_id = app_purging_tenant_id())', t);
  EXECUTE format('GRANT SELECT (tenant_id), DELETE ON %s TO app_purge', t);
END $$;

-- Every new company table calls apply_tenant_policy, so it gets the policy of the purge too.
CREATE OR REPLACE FUNCTION apply_tenant_policy(t regclass, changeable boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  name text := (SELECT relname FROM pg_class WHERE oid = t);
BEGIN
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %s (tenant_id, id)', name || '_tenant_id_id_key', t);
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %s TO app_runtime
    USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
  EXECUTE format('GRANT SELECT, INSERT ON %s TO app_runtime', t);
  IF changeable THEN
    EXECUTE format('GRANT UPDATE, DELETE ON %s TO app_runtime', t);
  END IF;
  PERFORM apply_purge_policy(t);
END $$;

-- The company tables that exist now: every table with `tenant_id not null`.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables s ON s.table_schema = c.table_schema AND s.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND c.is_nullable = 'NO' AND s.table_type = 'BASE TABLE'
  LOOP
    PERFORM apply_purge_policy(format('%I', t.table_name)::regclass);
  END LOOP;
END $$;

-- The history of the company itself stays with the row of the company: the purge must tell it from the rest.
GRANT SELECT (entity_type) ON state_transition TO app_purge;
GRANT SELECT (action) ON audit_log TO app_purge;
