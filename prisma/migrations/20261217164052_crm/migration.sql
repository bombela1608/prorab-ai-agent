-- AlterTable
ALTER TABLE "price_list" ADD COLUMN     "customer_id" UUID;

-- CreateTable
CREATE TABLE "customer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'person',
    "display_name" TEXT NOT NULL,
    "owner_membership_id" UUID,
    "preferred_channel" TEXT,
    "locale" TEXT,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "merged_into_id" UUID,
    "anonymised_at" TIMESTAMPTZ,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contact" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "value_normalized" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "bounced_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_address" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "label" TEXT,
    "address" JSONB NOT NULL,
    "geo" point,
    "access_notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_source" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "lead_source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "pipeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_stage" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "pipeline_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "lead_status" TEXT NOT NULL,
    "sla_minutes" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "pipeline_stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID,
    "source_id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "contact_name" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "need" TEXT,
    "estimated_value" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "owner_membership_id" UUID,
    "first_response_due_at" TIMESTAMPTZ,
    "lost_reason" TEXT,
    "duplicate_of_id" UUID,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "author_membership_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_tenant_id_display_name_idx" ON "customer"("tenant_id", "display_name");

-- CreateIndex
CREATE UNIQUE INDEX "customer_tenant_id_id_key" ON "customer"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "customer_contact_tenant_id_kind_value_normalized_idx" ON "customer_contact"("tenant_id", "kind", "value_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "customer_contact_tenant_id_id_key" ON "customer_contact"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_contact_tenant_id_customer_id_kind_value_normalize_key" ON "customer_contact"("tenant_id", "customer_id", "kind", "value_normalized");

-- CreateIndex
CREATE INDEX "customer_address_tenant_id_customer_id_idx" ON "customer_address"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_address_tenant_id_id_key" ON "customer_address"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_source_tenant_id_id_key" ON "lead_source"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_source_tenant_id_name_key" ON "lead_source"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_tenant_id_id_key" ON "pipeline"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_tenant_id_name_key" ON "pipeline"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_stage_tenant_id_id_key" ON "pipeline_stage"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_stage_tenant_id_pipeline_id_name_key" ON "pipeline_stage"("tenant_id", "pipeline_id", "name");

-- CreateIndex
CREATE INDEX "lead_tenant_id_status_stage_id_idx" ON "lead"("tenant_id", "status", "stage_id");

-- CreateIndex
CREATE INDEX "lead_tenant_id_customer_id_idx" ON "lead"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_tenant_id_id_key" ON "lead"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "note_tenant_id_subject_type_subject_id_idx" ON "note"("tenant_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "note_tenant_id_id_key" ON "note"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer" ADD CONSTRAINT "customer_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer" ADD CONSTRAINT "customer_tenant_id_owner_membership_id_fkey" FOREIGN KEY ("tenant_id", "owner_membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer" ADD CONSTRAINT "customer_tenant_id_merged_into_id_fkey" FOREIGN KEY ("tenant_id", "merged_into_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer_contact" ADD CONSTRAINT "customer_contact_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer_contact" ADD CONSTRAINT "customer_contact_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer_address" ADD CONSTRAINT "customer_address_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer_address" ADD CONSTRAINT "customer_address_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead_source" ADD CONSTRAINT "lead_source_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pipeline" ADD CONSTRAINT "pipeline_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_tenant_id_pipeline_id_fkey" FOREIGN KEY ("tenant_id", "pipeline_id") REFERENCES "pipeline"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_source_id_fkey" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "lead_source"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_stage_id_fkey" FOREIGN KEY ("tenant_id", "stage_id") REFERENCES "pipeline_stage"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_owner_membership_id_fkey" FOREIGN KEY ("tenant_id", "owner_membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_duplicate_of_id_fkey" FOREIGN KEY ("tenant_id", "duplicate_of_id") REFERENCES "lead"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_tenant_id_author_membership_id_fkey" FOREIGN KEY ("tenant_id", "author_membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

ALTER TABLE customer ADD CHECK (kind IN ('person', 'company'));
ALTER TABLE customer ADD CHECK (preferred_channel IN ('email', 'sms', 'phone', 'whatsapp', 'facebook'));
ALTER TABLE customer_contact ADD CHECK (kind IN ('phone', 'email', 'messenger'));
CREATE UNIQUE INDEX customer_contact_tenant_id_customer_id_kind_primary_key ON customer_contact (tenant_id, customer_id, kind) WHERE is_primary;
ALTER TABLE lead_source ADD CHECK (kind IN ('web_form', 'chat', 'phone', 'email', 'social', 'marketplace', 'ads', 'manual'));
CREATE UNIQUE INDEX pipeline_tenant_id_default_key ON pipeline (tenant_id) WHERE is_default;
ALTER TABLE pipeline_stage ADD CHECK (lead_status IN ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'disqualified'));
-- Deferred, so stages can swap their positions in one transaction.
ALTER TABLE pipeline_stage ADD CONSTRAINT pipeline_stage_tenant_id_pipeline_id_position_key UNIQUE (tenant_id, pipeline_id, position) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE lead ADD CHECK (status IN ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'disqualified'));
ALTER TABLE lead ADD CHECK (status <> 'lost' OR lost_reason IS NOT NULL);

SELECT apply_tenant_policy('customer');
SELECT apply_tenant_policy('customer_contact');
SELECT apply_tenant_policy('customer_address');
SELECT apply_tenant_policy('lead_source');
SELECT apply_tenant_policy('pipeline');
SELECT apply_tenant_policy('pipeline_stage');
SELECT apply_tenant_policy('lead');
-- Notes cannot be changed or deleted (MVP-B6, decided): app_runtime may add and read them.
SELECT apply_tenant_policy('note', false);
