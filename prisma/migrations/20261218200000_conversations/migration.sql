-- AlterTable
ALTER TABLE "lead" ADD COLUMN     "conversation_id" UUID;

-- CreateTable
CREATE TABLE "channel_account" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "public_key" TEXT,
    "allowed_origins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "registration" TEXT NOT NULL DEFAULT 'none',
    "provider_ref" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "last_seen_at" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "channel_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel_account_id" UUID,
    "audience" TEXT NOT NULL,
    "customer_id" UUID,
    "visitor_name" TEXT,
    "visitor_token_hash" TEXT,
    "visitor_phone" TEXT,
    "visitor_email" TEXT,
    "customer_verified_at" TIMESTAMPTZ,
    "status" TEXT NOT NULL DEFAULT 'received',
    "handled_by" TEXT,
    "assignee_membership_id" UUID,
    "intent" TEXT,
    "summary" TEXT,
    "locale" TEXT,
    "previous_id" UUID,
    "ai_turn" INTEGER NOT NULL DEFAULT 0,
    "is_spam" BOOLEAN NOT NULL DEFAULT false,
    "waiting_since" TIMESTAMPTZ,
    "last_message_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "author_type" TEXT NOT NULL,
    "author_id" UUID,
    "channel" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL,
    "data" JSONB,
    "client_id" UUID,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "provider_ref" TEXT,
    "delivery_state" TEXT NOT NULL DEFAULT 'pending',
    "delivery_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handoff" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ NOT NULL,
    "accepted_by" UUID,
    "accepted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "handoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_account_public_key_key" ON "channel_account"("public_key");

-- CreateIndex
CREATE UNIQUE INDEX "channel_account_tenant_id_id_key" ON "channel_account"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_account_kind_address_key" ON "channel_account"("kind", "address");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_status_last_message_at_idx" ON "conversation"("tenant_id", "status", "last_message_at");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_customer_id_idx" ON "conversation"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_visitor_token_hash_idx" ON "conversation"("tenant_id", "visitor_token_hash");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_visitor_phone_idx" ON "conversation"("tenant_id", "visitor_phone");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_visitor_email_idx" ON "conversation"("tenant_id", "visitor_email");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_tenant_id_id_key" ON "conversation"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "message_tenant_id_conversation_id_created_at_idx" ON "message"("tenant_id", "conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_tenant_id_id_key" ON "message"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "handoff_tenant_id_id_key" ON "handoff"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "channel_account" ADD CONSTRAINT "channel_account_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_tenant_id_channel_account_id_fkey" FOREIGN KEY ("tenant_id", "channel_account_id") REFERENCES "channel_account"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_tenant_id_assignee_membership_id_fkey" FOREIGN KEY ("tenant_id", "assignee_membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_tenant_id_previous_id_fkey" FOREIGN KEY ("tenant_id", "previous_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "handoff" ADD CONSTRAINT "handoff_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "handoff" ADD CONSTRAINT "handoff_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "handoff" ADD CONSTRAINT "handoff_tenant_id_accepted_by_fkey" FOREIGN KEY ("tenant_id", "accepted_by") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B1.

ALTER TABLE channel_account ALTER COLUMN allowed_origins SET NOT NULL;
ALTER TABLE channel_account ADD CHECK (kind IN ('web', 'phone', 'sms', 'email', 'whatsapp', 'facebook'));
ALTER TABLE channel_account ADD CHECK (registration IN ('none', 'pending', 'approved', 'rejected'));
ALTER TABLE conversation ADD CHECK (audience IN ('customer', 'staff'));
ALTER TABLE conversation ADD CHECK (status IN ('received', 'ai_active', 'human_queued', 'waiting_customer', 'resolved', 'human_active', 'closed'));
ALTER TABLE conversation ADD CHECK (handled_by IN ('ai', 'human'));
ALTER TABLE message ADD CHECK (author_type IN ('customer', 'staff', 'ai', 'system'));
ALTER TABLE message ADD CHECK (channel IN ('web', 'phone', 'sms', 'email', 'whatsapp', 'facebook'));
ALTER TABLE message ADD CHECK (kind IN ('text', 'proposal', 'booking', 'event'));
ALTER TABLE message ADD CHECK (delivery_state IN ('writing', 'pending', 'sent', 'delivered', 'failed', 'dropped'));
ALTER TABLE message ADD CHECK (kind IN ('text', 'event') OR data IS NOT NULL);
ALTER TABLE handoff ADD CHECK (reason IN ('low_confidence', 'complaint', 'requested', 'tool_failure', 'provider_failure', 'after_hours', 'cost_limit', 'other_channel'));

-- The same client_id again is the same message; one conversation makes at most one lead; one open handoff.
CREATE UNIQUE INDEX message_tenant_id_conversation_id_client_id_key ON message (tenant_id, conversation_id, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX message_tenant_id_conversation_id_provider_ref_key ON message (tenant_id, conversation_id, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX lead_tenant_id_conversation_id_key ON lead (tenant_id, conversation_id) WHERE conversation_id IS NOT NULL;
CREATE UNIQUE INDEX handoff_tenant_id_conversation_id_open_key ON handoff (tenant_id, conversation_id) WHERE accepted_at IS NULL;

SELECT apply_tenant_policy('channel_account');
SELECT apply_tenant_policy('conversation');
SELECT apply_tenant_policy('message');
SELECT apply_tenant_policy('handoff');

-- A request to the widget names only its public key, so the company of the key is found before withTenant.
CREATE POLICY system_access ON channel_account TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE ON channel_account TO app_system;
