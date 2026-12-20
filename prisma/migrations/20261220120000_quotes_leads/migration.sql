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

-- The stage "Quoted" is not added here: a pipeline gets it with the first sent quote of one of its leads
-- (ensureQuotedStage in src/modules/crm), so this migration reads no company data.
