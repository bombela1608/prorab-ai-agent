-- #562 (PILOT-F7.D18): the block Follow up finds the leads without activity. A lead is active when it changes, when a
-- note or a task is added to it, when one of its tasks is done, and when a message comes in its conversation. Those
-- writes move last_activity_at; src/modules/crm/last-activity.ts holds the rule.
ALTER TABLE "lead" ADD COLUMN "last_activity_at" TIMESTAMPTZ;

-- One statement for all leads: the latest of the lead's own change, its notes, its tasks and the messages of its
-- conversation.
UPDATE "lead" l
SET "last_activity_at" = GREATEST(l0."updated_at", a."at")
FROM "lead" l0
LEFT JOIN (
  SELECT "tenant_id", "lead_id", MAX("at") AS "at"
  FROM (
    SELECT "tenant_id", "subject_id" AS "lead_id", "created_at" AS "at" FROM "note" WHERE "subject_type" = 'lead'
    UNION ALL
    SELECT "tenant_id", "subject_id", COALESCE("done_at", "created_at") FROM "task" WHERE "subject_type" = 'lead'
    UNION ALL
    SELECT ld."tenant_id", ld."id", m."created_at" FROM "lead" ld JOIN "message" m ON m."tenant_id" = ld."tenant_id" AND m."conversation_id" = ld."conversation_id"
  ) AS "events"
  GROUP BY "tenant_id", "lead_id"
) AS a ON a."tenant_id" = l0."tenant_id" AND a."lead_id" = l0."id"
WHERE l0."id" = l."id";

ALTER TABLE "lead" ALTER COLUMN "last_activity_at" SET NOT NULL, ALTER COLUMN "last_activity_at" SET DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "lead_tenant_id_last_activity_at_idx" ON "lead"("tenant_id", "last_activity_at");
