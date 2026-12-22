-- PILOT-B11.1 (#581): the base of the public demo. Mirrors docs/data-model/schema.sql and docs/multi-tenancy.md#isolation.
-- The role app_demo reads what app_runtime reads, only in a company with is_demo, and changes nothing. So the
-- database refuses a write of a demo session that the code lets through by mistake. Prisma cannot express roles and
-- policies, so they are written by hand.

-- AlterTable
ALTER TABLE "tenant" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "app_user" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN CREATE ROLE app_demo NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO app_demo;

-- The login of the application belongs to app_demo too, without inheriting its rights, so withTenant can set it.
-- scripts/release-database.ts and docker/postgres/init.sql do the same for a new login; this covers the existing ones.
DO $$
DECLARE
  login record;
BEGIN
  FOR login IN
    SELECT m.rolname FROM pg_auth_members a
    JOIN pg_roles r ON r.oid = a.roleid
    JOIN pg_roles m ON m.oid = a.member
    WHERE r.rolname = 'app_runtime' AND m.rolcanlogin
  LOOP
    EXECUTE format('GRANT app_demo TO %I', login.rolname);
  END LOOP;
END $$;

-- The demo company reads its own row, and only while it has is_demo.
CREATE POLICY own_tenant_demo ON tenant FOR SELECT TO app_demo USING (id = app_tenant_id() AND is_demo);
GRANT SELECT ON tenant TO app_demo;

-- True while the company of the open transaction has is_demo. plpgsql and the rights of the caller, as in
-- docs/data-model/schema.sql: app_demo sees the row of the company only through own_tenant_demo.
CREATE FUNCTION demo_is_open() RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM tenant WHERE id = app_tenant_id() AND is_demo);
END $$;

-- Lets app_demo read the rows of a company table in the demo company, and nothing else. The inner select lets
-- PostgreSQL check once per query, not once per row.
CREATE FUNCTION apply_demo_policy(t regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE POLICY demo_view ON %s FOR SELECT TO app_demo
    USING (tenant_id = app_tenant_id() AND (SELECT demo_is_open()))', t);
  EXECUTE format('GRANT SELECT ON %s TO app_demo', t);
END $$;

-- Every new company table calls apply_tenant_policy, so it gets the policy of the demo too.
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
  PERFORM apply_demo_policy(t);
END $$;

-- The company tables that exist now: every table with `tenant_id not null` that app_runtime reads.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables s ON s.table_schema = c.table_schema AND s.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND c.is_nullable = 'NO' AND s.table_type = 'BASE TABLE'
  LOOP
    -- Checked here, not in the query: there PostgreSQL may test the privilege on rows of other schemas first.
    IF has_table_privilege('app_runtime', format('public.%I', t.table_name), 'SELECT') THEN
      PERFORM apply_demo_policy(format('public.%I', t.table_name)::regclass);
    END IF;
  END LOOP;
END $$;

-- The people of the demo company, as app_runtime sees its colleagues.
CREATE POLICY demo_colleagues ON app_user FOR SELECT TO app_demo
  USING (EXISTS (SELECT 1 FROM membership m WHERE m.user_id = app_user.id));
GRANT SELECT ON app_user TO app_demo;
