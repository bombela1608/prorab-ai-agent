-- PILOT-B4, second part (#413): quotes of leads, approvals, and the stage "Quoted".

-- The quotes of a lead are read when one of them ends.
CREATE INDEX "quote_tenant_id_lead_id_idx" ON "quote"("tenant_id", "lead_id");

-- Rules the first part left out (review of #468).
ALTER TABLE quote ADD CHECK (subtotal >= 0 AND tax_total >= 0 AND discount_total >= 0);
ALTER TABLE quote ADD CHECK (revision >= 1);
ALTER TABLE quote_line ADD CHECK (tax_rate BETWEEN 0 AND 1);
ALTER TABLE approval_request ADD CONSTRAINT approval_request_decided CHECK (
  (decision IS NULL AND decided_by IS NULL AND decided_at IS NULL) OR (decision IS NOT NULL AND decided_at IS NOT NULL)
);

-- The stage "Quoted" goes before "Won" in each pipeline that has no stage for `quoted`, or last if it has no "Won".
-- The owner of the schema reads every company here, so the two tables leave forced row-level security for this step
-- only; it is forced again below, in the same migration.
ALTER TABLE pipeline NO FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline_stage NO FORCE ROW LEVEL SECURITY;

CREATE TEMPORARY TABLE quoted_stage AS
SELECT p.tenant_id, p.id AS pipeline_id,
  COALESCE(
    (SELECT min(s.position) FROM pipeline_stage s WHERE s.tenant_id = p.tenant_id AND s.pipeline_id = p.id AND s.lead_status = 'won'),
    (SELECT COALESCE(max(s.position) + 1, 0) FROM pipeline_stage s WHERE s.tenant_id = p.tenant_id AND s.pipeline_id = p.id)
  ) AS position
FROM pipeline p
WHERE NOT EXISTS (SELECT 1 FROM pipeline_stage s WHERE s.tenant_id = p.tenant_id AND s.pipeline_id = p.id AND s.lead_status = 'quoted')
  AND NOT EXISTS (SELECT 1 FROM pipeline_stage s WHERE s.tenant_id = p.tenant_id AND s.pipeline_id = p.id AND s.name = 'Quoted');

UPDATE pipeline_stage s SET position = s.position + 1, updated_at = CURRENT_TIMESTAMP, version = s.version + 1
FROM quoted_stage q
WHERE s.tenant_id = q.tenant_id AND s.pipeline_id = q.pipeline_id AND s.position >= q.position;

INSERT INTO pipeline_stage (id, tenant_id, pipeline_id, name, position, lead_status)
SELECT gen_random_uuid(), q.tenant_id, q.pipeline_id, 'Quoted', q.position, 'quoted' FROM quoted_stage q;

DROP TABLE quoted_stage;

ALTER TABLE pipeline FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline_stage FORCE ROW LEVEL SECURITY;
