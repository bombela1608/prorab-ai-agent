-- CreateTable
CREATE TABLE "task" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT,
    "subject_id" UUID,
    "title" TEXT NOT NULL,
    "assignee_membership_id" UUID,
    "due_at" TIMESTAMPTZ,
    "done_at" TIMESTAMPTZ,
    "created_by_type" TEXT NOT NULL,
    "created_by_id" UUID,
    "dedup_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "task_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_tenant_id_assignee_membership_id_done_at_due_at_idx" ON "task"("tenant_id", "assignee_membership_id", "done_at", "due_at");

-- CreateIndex
CREATE INDEX "task_tenant_id_subject_type_subject_id_idx" ON "task"("tenant_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_tenant_id_id_key" ON "task"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "task_tenant_id_dedup_key_key" ON "task"("tenant_id", "dedup_key");

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_tenant_id_assignee_membership_id_fkey" FOREIGN KEY ("tenant_id", "assignee_membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B10.
ALTER TABLE task ADD CHECK (created_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));

SELECT apply_tenant_policy('task');
