-- CreateTable
CREATE TABLE "sales_order" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "lead_id" UUID,
    "source_id" UUID,
    "address_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "hold_reason" TEXT,
    "cancel_reason" TEXT,
    "requested_from" TIMESTAMPTZ,
    "requested_to" TIMESTAMPTZ,
    "subtotal" BIGINT NOT NULL,
    "discount_total" BIGINT NOT NULL DEFAULT 0,
    "tax_total" BIGINT NOT NULL,
    "total" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "confirmed_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "created_by_type" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sales_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "catalog_item_id" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "discount" BIGINT NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(7,6) NOT NULL DEFAULT 0,
    "total" BIGINT NOT NULL,
    "fulfilment" TEXT NOT NULL,
    "fulfilled_quantity" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "removed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequence" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "next_value" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "document_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_order_tenant_id_customer_id_idx" ON "sales_order"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "sales_order_tenant_id_status_location_id_idx" ON "sales_order"("tenant_id", "status", "location_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_tenant_id_id_key" ON "sales_order"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_tenant_id_number_key" ON "sales_order"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "order_line_tenant_id_id_key" ON "order_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "order_line_tenant_id_order_id_position_key" ON "order_line"("tenant_id", "order_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "document_sequence_tenant_id_id_key" ON "document_sequence"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_sequence_tenant_id_kind_key" ON "document_sequence"("tenant_id", "kind");

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "lead"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_source_id_fkey" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "lead_source"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_address_id_fkey" FOREIGN KEY ("tenant_id", "address_id") REFERENCES "customer_address"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_line" ADD CONSTRAINT "order_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_line" ADD CONSTRAINT "order_line_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "sales_order"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_line" ADD CONSTRAINT "order_line_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_item"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "document_sequence" ADD CONSTRAINT "document_sequence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

ALTER TABLE sales_order ADD CHECK (status IN ('requested', 'confirmed', 'cancelled', 'in_progress', 'on_hold', 'completed', 'closed'));
ALTER TABLE sales_order ADD CHECK (hold_reason IN ('parts', 'payment', 'customer', 'other'));
ALTER TABLE sales_order ADD CHECK (created_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));
ALTER TABLE sales_order ADD CHECK (status <> 'on_hold' OR hold_reason IS NOT NULL);
ALTER TABLE order_line ADD CHECK (fulfilment IN ('appointment', 'delivery', 'pickup', 'production'));
ALTER TABLE order_line ADD CHECK (fulfilled_quantity >= 0 AND fulfilled_quantity <= quantity);
ALTER TABLE document_sequence ADD CHECK (kind IN ('quote', 'sales_order', 'invoice', 'credit_note', 'receipt', 'purchase_order', 'production_order'));

SELECT apply_tenant_policy('sales_order');
SELECT apply_tenant_policy('order_line');
SELECT apply_tenant_policy('document_sequence');
