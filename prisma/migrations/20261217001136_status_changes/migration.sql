-- CreateTable
CREATE TABLE "state_transition" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "from_state" TEXT,
    "event" TEXT NOT NULL,
    "to_state" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_id" UUID,
    "reason" TEXT,
    "event_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "state_transition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ,
    "failed_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "fire_at" TIMESTAMPTZ NOT NULL,
    "claimed_until" TIMESTAMPTZ,
    "done_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "timer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "state_transition_tenant_id_entity_type_entity_id_created_at_idx" ON "state_transition"("tenant_id", "entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "state_transition_tenant_id_id_key" ON "state_transition"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "state_transition_tenant_id_event_id_entity_type_entity_id_key" ON "state_transition"("tenant_id", "event_id", "entity_type", "entity_id");

-- CreateIndex
-- Only the waiting events. Prisma cannot write the condition; it keeps the index by its name.
CREATE INDEX "outbox_event_created_at_idx" ON "outbox_event"("created_at") WHERE published_at IS NULL AND failed_at IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "outbox_event_tenant_id_id_key" ON "outbox_event"("tenant_id", "id");

-- CreateIndex
-- Only the timers that have not fired.
CREATE INDEX "timer_fire_at_idx" ON "timer"("fire_at") WHERE done_at IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "timer_tenant_id_id_key" ON "timer"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "timer_tenant_id_entity_type_entity_id_event_fire_at_key" ON "timer"("tenant_id", "entity_type", "entity_id", "event", "fire_at");

-- AddForeignKey
ALTER TABLE "state_transition" ADD CONSTRAINT "state_transition_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "timer" ADD CONSTRAINT "timer_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Hand-written rules. Prisma cannot express them. See docs/multi-tenancy.md#isolation.

ALTER TABLE state_transition ADD CHECK (actor_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));

-- History is never changed or deleted by the application.
SELECT apply_tenant_policy('state_transition', false);

-- Commands write events and timers in the transaction of their company. The worker reads them for all companies.
SELECT apply_tenant_policy('outbox_event');
CREATE POLICY system_access ON outbox_event TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE, DELETE ON outbox_event TO app_system;

SELECT apply_tenant_policy('timer');
CREATE POLICY system_access ON timer TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE, DELETE ON timer TO app_system;
