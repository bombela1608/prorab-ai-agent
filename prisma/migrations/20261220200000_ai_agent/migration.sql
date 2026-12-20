-- PILOT-B3.2 (#438): the tables of the AI agent, an address held during a chat, the conversation of a visit and the place of a
-- service. Mirrors docs/data-model/schema.sql.
-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "conversation_id" UUID,
ADD COLUMN     "held_address" JSONB;

-- AlterTable
-- The default fills existing rows and serves code released before PILOT-B3, which saves services without a place, while a
-- release replaces it: such a save still passes the check below.
ALTER TABLE "catalog_item" ADD COLUMN     "place" TEXT DEFAULT 'customer';

-- CreateTable
CREATE TABLE "ai_agent" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "tone" TEXT NOT NULL DEFAULT 'friendly',
    "operating_hours" JSONB NOT NULL,
    "instructions" TEXT,
    "allowed_tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "handoff_threshold" DECIMAL(7,4) NOT NULL DEFAULT 0.7,
    "locales" TEXT[] DEFAULT ARRAY['en', 'es']::TEXT[],
    "daily_cost_limit" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ai_agent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ai_agent_id" UUID NOT NULL,
    "conversation_id" UUID,
    "model" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "confidence" DECIMAL(7,4),
    "outcome" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_micros" BIGINT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tool_call" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ai_run_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "tool" TEXT NOT NULL,
    "arguments" JSONB NOT NULL,
    "result" JSONB,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_call_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_citation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ai_run_id" UUID NOT NULL,
    "chunk_id" UUID,
    "tool_call_position" INTEGER,
    "excerpt" TEXT NOT NULL,
    "score" DECIMAL(7,4),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_citation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_agent_tenant_id_id_key" ON "ai_agent"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_agent_tenant_id_name_key" ON "ai_agent"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "ai_run_tenant_id_conversation_id_idx" ON "ai_run"("tenant_id", "conversation_id");

-- CreateIndex
CREATE INDEX "ai_run_tenant_id_created_at_idx" ON "ai_run"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_run_tenant_id_id_key" ON "ai_run"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tool_call_tenant_id_id_key" ON "ai_tool_call"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tool_call_tenant_id_ai_run_id_position_key" ON "ai_tool_call"("tenant_id", "ai_run_id", "position");

-- CreateIndex
CREATE INDEX "ai_citation_tenant_id_ai_run_id_idx" ON "ai_citation"("tenant_id", "ai_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_citation_tenant_id_id_key" ON "ai_citation"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "appointment_tenant_id_conversation_id_idx" ON "appointment"("tenant_id", "conversation_id");

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_agent" ADD CONSTRAINT "ai_agent_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_tenant_id_ai_agent_id_fkey" FOREIGN KEY ("tenant_id", "ai_agent_id") REFERENCES "ai_agent"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_tool_call" ADD CONSTRAINT "ai_tool_call_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_tool_call" ADD CONSTRAINT "ai_tool_call_tenant_id_ai_run_id_fkey" FOREIGN KEY ("tenant_id", "ai_run_id") REFERENCES "ai_run"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_citation" ADD CONSTRAINT "ai_citation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_citation" ADD CONSTRAINT "ai_citation_tenant_id_ai_run_id_fkey" FOREIGN KEY ("tenant_id", "ai_run_id") REFERENCES "ai_run"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that the Prisma schema cannot hold.
ALTER TABLE "ai_agent" ADD CHECK (audience IN ('customer', 'staff'));
ALTER TABLE "ai_agent" ADD CHECK (tone IN ('neutral', 'friendly', 'formal'));
ALTER TABLE "ai_agent" ADD CHECK (handoff_threshold BETWEEN 0 AND 1);
ALTER TABLE "ai_run" ADD CHECK (outcome IN ('replied', 'acted', 'handed_off', 'cancelled', 'failed'));
ALTER TABLE "appointment" DROP CONSTRAINT appointment_on_site_address;
ALTER TABLE "appointment" ADD CONSTRAINT appointment_on_site_address
  CHECK (kind <> 'on_site' OR address_id IS NOT NULL OR held_address IS NOT NULL OR status = 'cancelled');
ALTER TABLE "appointment" ADD CHECK (held_address IS NULL OR status = 'held');
ALTER TABLE "catalog_item" ADD CHECK (place IN ('customer', 'location'));

-- Existing data. Row level security is forced on company tables, so even their owner sees no row through it. The owner
-- runs the migrations; for these two statements it reads its own tables without forcing, and forces again before the
-- end of the migration, which runs as one transaction. No policy and no right changes.
ALTER TABLE "tenant" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "catalog_item" NO FORCE ROW LEVEL SECURITY;

-- Existing services got the place of the customer from the default, as all services were before; other items have none.
UPDATE "catalog_item" SET place = NULL WHERE kind <> 'service';

-- Each company has one agent for its customers, off until the owner turns it on. Ids are UUIDv7 (src/platform/ids.ts).
INSERT INTO "ai_agent" (id, tenant_id, name, audience, operating_hours, currency)
SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
         PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3) FROM 1 FOR 6),
         52, 1), 53, 1), 'hex')::uuid,
       id, 'Assistant', 'customer', '{"mode": "always"}', currency
FROM "tenant" WHERE status NOT IN ('purging', 'deleted');

ALTER TABLE "catalog_item" FORCE ROW LEVEL SECURITY;
ALTER TABLE "tenant" FORCE ROW LEVEL SECURITY;

ALTER TABLE "catalog_item" ADD CHECK ((kind = 'service') = (place IS NOT NULL));

SELECT apply_tenant_policy('ai_agent');
SELECT apply_tenant_policy('ai_run', false);
SELECT apply_tenant_policy('ai_tool_call', false);
SELECT apply_tenant_policy('ai_citation', false);

-- The data step above must leave row level security forced on both tables, also when this file is run by hand.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname IN ('tenant', 'catalog_item') AND relnamespace = 'public'::regnamespace AND NOT relforcerowsecurity) THEN
    RAISE EXCEPTION 'Row level security is not forced on tenant or catalog_item.';
  END IF;
END $$;
