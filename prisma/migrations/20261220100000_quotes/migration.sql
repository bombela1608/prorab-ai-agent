-- AlterTable
ALTER TABLE "sales_order" ADD COLUMN     "quote_id" UUID;

-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "link_version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "invoice" ADD COLUMN     "link_version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "quote" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lead_id" UUID,
    "customer_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "address_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "valid_until" DATE NOT NULL,
    "subtotal" BIGINT NOT NULL,
    "discount_total" BIGINT NOT NULL DEFAULT 0,
    "tax_total" BIGINT NOT NULL,
    "total" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "message" TEXT,
    "supersedes_id" UUID,
    "sent_at" TIMESTAMPTZ,
    "viewed_at" TIMESTAMPTZ,
    "accepted_name" TEXT,
    "accepted_note" TEXT,
    "accepted_ip" INET,
    "accepted_at" TIMESTAMPTZ,
    "decline_reason" TEXT,
    "pdf_file_id" UUID,
    "pdf_checksum" TEXT,
    "link_version" INTEGER NOT NULL DEFAULT 1,
    "created_by_type" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "catalog_item_id" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "discount" BIGINT NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(7,6) NOT NULL DEFAULT 0,
    "total" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "quote_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "ai_run_id" UUID,
    "requested_by_type" TEXT NOT NULL,
    "requested_by_id" UUID,
    "decision" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "comment" TEXT,
    "expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_tenant_id_customer_id_idx" ON "quote"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "quote_tenant_id_status_valid_until_idx" ON "quote"("tenant_id", "status", "valid_until");

-- CreateIndex
CREATE UNIQUE INDEX "quote_tenant_id_id_key" ON "quote"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_tenant_id_number_revision_key" ON "quote"("tenant_id", "number", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "quote_line_tenant_id_id_key" ON "quote_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_line_tenant_id_quote_id_position_key" ON "quote_line"("tenant_id", "quote_id", "position");

-- CreateIndex
CREATE INDEX "approval_request_tenant_id_decision_expires_at_idx" ON "approval_request"("tenant_id", "decision", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_tenant_id_id_key" ON "approval_request"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_quote_id_fkey" FOREIGN KEY ("tenant_id", "quote_id") REFERENCES "quote"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "lead"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_address_id_fkey" FOREIGN KEY ("tenant_id", "address_id") REFERENCES "customer_address"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_supersedes_id_fkey" FOREIGN KEY ("tenant_id", "supersedes_id") REFERENCES "quote"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_pdf_file_id_fkey" FOREIGN KEY ("tenant_id", "pdf_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_tenant_id_quote_id_fkey" FOREIGN KEY ("tenant_id", "quote_id") REFERENCES "quote"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_item"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_tenant_id_decided_by_fkey" FOREIGN KEY ("tenant_id", "decided_by") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B4.
ALTER TABLE quote ADD CHECK (status IN ('draft', 'sent', 'pending_approval', 'accepted', 'declined', 'expired', 'superseded', 'withdrawn'));
ALTER TABLE quote ADD CHECK (created_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));
ALTER TABLE quote ADD CHECK (total >= 0);
ALTER TABLE quote_line ADD CONSTRAINT line_amounts CHECK (quantity > 0 AND unit_price >= 0 AND discount BETWEEN 0 AND quantity * unit_price);
ALTER TABLE approval_request ADD CHECK (requested_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));
ALTER TABLE approval_request ADD CHECK (decision IN ('approved', 'rejected'));
-- One open request per record and action.
CREATE UNIQUE INDEX approval_request_open_key ON approval_request (tenant_id, subject_type, subject_id, action) WHERE decision IS NULL;
-- An order comes from one quote, and a quote makes one order.
CREATE UNIQUE INDEX sales_order_tenant_id_quote_id_key ON sales_order (tenant_id, quote_id) WHERE quote_id IS NOT NULL;

SELECT apply_tenant_policy('quote');
SELECT apply_tenant_policy('quote_line');
SELECT apply_tenant_policy('approval_request');
