-- #105: a handoff that nobody accepted closes when its conversation stops waiting for a person (resolved or spam).
ALTER TABLE "handoff" ADD COLUMN "closed_at" TIMESTAMPTZ;

-- One open handoff per conversation: neither accepted nor closed.
DROP INDEX handoff_tenant_id_conversation_id_open_key;
CREATE UNIQUE INDEX handoff_tenant_id_conversation_id_open_key ON handoff (tenant_id, conversation_id) WHERE accepted_at IS NULL AND closed_at IS NULL;

-- Handoffs left open by conversations that no longer wait for a person close at their last change.
UPDATE handoff h SET closed_at = c.updated_at
FROM conversation c
WHERE c.tenant_id = h.tenant_id AND c.id = h.conversation_id AND h.accepted_at IS NULL AND c.status <> 'human_queued';
