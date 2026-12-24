-- #567: the old link of a replaced quote walks its revisions by supersedes_id (src/modules/quotes/portal.ts,
-- replacedByToken). Without an index each step of that walk read every quote of the company.
CREATE INDEX "quote_tenant_id_supersedes_id_idx" ON "quote"("tenant_id", "supersedes_id");
