-- PILOT-B11.4 (#584): the purge job deletes the old copies of the demo company, as docs/multi-tenancy.md#isolation says.
-- An old copy has is_demo and an address that starts with demo-old- (src/modules/demo/copies.ts, DEMO_OLD_PREFIX). The
-- policies of the purge already ask this function for the company whose rows they may delete, so every company table
-- follows without a policy of its own.
GRANT SELECT (is_demo, slug) ON tenant TO app_purge;

CREATE OR REPLACE FUNCTION app_purging_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM tenant WHERE id = app_tenant_id() AND (status = 'purging' OR (is_demo AND slug LIKE 'demo-old-%')) $$;

-- Of an old copy no row stays: the purge deletes its acceptance of the terms and then its row in tenant. A company
-- deleted on request keeps both. terms_acceptance had no row-level security; app_system keeps all its rights, and the owner is not limited.
ALTER TABLE terms_acceptance ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_access ON terms_acceptance TO app_system USING (true) WITH CHECK (true);
CREATE POLICY purge_old_demo_copy ON terms_acceptance TO app_purge USING (tenant_id = app_purging_tenant_id() AND tenant_id IN (SELECT id FROM tenant WHERE is_demo));
GRANT SELECT (tenant_id), DELETE ON terms_acceptance TO app_purge;

CREATE POLICY purge_old_demo_copy ON tenant FOR DELETE TO app_purge USING (id = app_purging_tenant_id() AND is_demo);
GRANT DELETE ON tenant TO app_purge;
