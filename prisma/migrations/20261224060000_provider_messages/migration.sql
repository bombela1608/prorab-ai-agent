-- PILOT-B5 part 3: connections to payment providers and their messages. Mirrors docs/data-model/schema.sql. The tables
-- are new and empty, so FORCE row-level security does not get in the way here.
-- AlterTable
ALTER TABLE "payment" ADD COLUMN "dispute_due_at" TIMESTAMPTZ,
ADD COLUMN "dispute_reason" TEXT;

-- CreateTable
CREATE TABLE "integration_provider" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "auth_kind" TEXT NOT NULL,
    "is_native" BOOLEAN NOT NULL DEFAULT true,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "integration_provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_connection" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'authorizing',
    "external_account_id" TEXT,
    "account_name" TEXT,
    "credential_ref" TEXT,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "settings" JSONB NOT NULL DEFAULT '{}',
    "connected_by" UUID,
    "last_sync_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "integration_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "connection_id" UUID,
    "source" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "processed_at" TIMESTAMPTZ,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "inbound_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_provider_key_key" ON "integration_provider"("key");

-- CreateIndex
CREATE INDEX "integration_connection_tenant_id_status_idx" ON "integration_connection"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "integration_connection_tenant_id_id_key" ON "integration_connection"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "inbound_event_tenant_id_processed_at_idx" ON "inbound_event"("tenant_id", "processed_at");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_event_tenant_id_id_key" ON "inbound_event"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_event_tenant_id_source_provider_event_id_key" ON "inbound_event"("tenant_id", "source", "provider_event_id");

-- AddForeignKey
ALTER TABLE "integration_connection" ADD CONSTRAINT "integration_connection_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "integration_connection" ADD CONSTRAINT "integration_connection_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "integration_provider"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "integration_connection" ADD CONSTRAINT "integration_connection_tenant_id_connected_by_fkey" FOREIGN KEY ("tenant_id", "connected_by") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "inbound_event" ADD CONSTRAINT "inbound_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "inbound_event" ADD CONSTRAINT "inbound_event_tenant_id_connection_id_fkey" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "integration_connection"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express.
ALTER TABLE "integration_provider" ADD CONSTRAINT "integration_provider_category" CHECK (category IN ('crm', 'finance', 'ecommerce', 'communication', 'erp', 'ads', 'banking'));
ALTER TABLE "integration_provider" ADD CONSTRAINT "integration_provider_auth_kind" CHECK (auth_kind IN ('oauth2', 'api_key', 'connect'));
ALTER TABLE "integration_connection" ADD CONSTRAINT "integration_connection_status" CHECK (status IN ('authorizing', 'connected', 'disconnected', 'degraded', 'needs_reauth'));
-- One live connection per account at a provider, across all companies: a message names the account, and so exactly one
-- company (review of #708). Unique indexes are not limited by row-level security.
CREATE UNIQUE INDEX integration_connection_provider_account_key ON integration_connection (provider_id, external_account_id) WHERE status <> 'disconnected';

-- The catalog is global: everyone reads it, and app_system keeps it.
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_provider TO app_system;
GRANT SELECT ON integration_provider TO app_runtime;
GRANT SELECT ON integration_provider TO app_demo;
-- Stripe Connect is the one payment provider of the pilot (decided in PILOT-B5).
INSERT INTO integration_provider (id, key, name, category, auth_kind) VALUES ('0b9d2f4e-5c1a-4e7b-9a3f-6d8e1c2b7a50', 'stripe', 'Stripe', 'finance', 'connect');

SELECT apply_tenant_policy('integration_connection');
-- /hooks/stripe finds the company of a message by its account, before any company is known (docs/multi-tenancy.md). It
-- only reads; the connect flow adds what it needs to change (review of #708).
CREATE POLICY system_read ON integration_connection FOR SELECT TO app_system USING (true);
GRANT SELECT ON integration_connection TO app_system;
SELECT apply_tenant_policy('inbound_event');
