-- #535: the UPDATE of 20261220010000_handoff_closed changed no row online. The migrations run as the owner of the schema,
-- which is no superuser there, and handoff and conversation force row level security, so the owner saw no row. This runs
-- the same step again: for this one statement the owner reads both tables without forcing, as 20261220200000_ai_agent
-- does for tenant, and forces again before the end of the migration, which runs as one transaction. No policy and no
-- right changes. Only open handoffs change: none is deleted, and a handoff that is accepted or closed stays as it is.
ALTER TABLE "handoff" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "conversation" NO FORCE ROW LEVEL SECURITY;

-- Handoffs left open by conversations that no longer wait for a person close at the last change of the conversation.
UPDATE handoff h SET closed_at = c.updated_at
FROM conversation c
WHERE c.tenant_id = h.tenant_id AND c.id = h.conversation_id
  AND h.accepted_at IS NULL AND h.closed_at IS NULL AND c.status <> 'human_queued';

ALTER TABLE "handoff" FORCE ROW LEVEL SECURITY;
ALTER TABLE "conversation" FORCE ROW LEVEL SECURITY;

-- The step above must leave row level security forced, also when this file is run by hand.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname IN ('handoff', 'conversation') AND relnamespace = 'public'::regnamespace AND NOT relforcerowsecurity) THEN
    RAISE EXCEPTION 'Row level security is not forced on handoff or conversation.';
  END IF;
END $$;
