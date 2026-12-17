-- CreateTable
CREATE TABLE "catalog_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "sku" TEXT,
    "barcode" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'each',
    "duration_minutes" INTEGER,
    "track_stock" BOOLEAN NOT NULL DEFAULT false,
    "tax_category" TEXT NOT NULL DEFAULT 'standard',
    "custom" JSONB NOT NULL DEFAULT '{}',
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "catalog_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "location_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "valid_from" DATE,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "price_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "min_quantity" DECIMAL(14,4) NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rate" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "jurisdiction" TEXT NOT NULL,
    "tax_category" TEXT NOT NULL,
    "rate" DECIMAL(7,6) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "tax_rate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "catalog_item_tenant_id_id_key" ON "catalog_item"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_tenant_id_id_key" ON "price_list"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_tenant_id_name_key" ON "price_list"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "price_tenant_id_id_key" ON "price"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "price_tenant_id_price_list_id_catalog_item_id_min_quantity_key" ON "price"("tenant_id", "price_list_id", "catalog_item_id", "min_quantity");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rate_tenant_id_id_key" ON "tax_rate"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rate_tenant_id_jurisdiction_tax_category_valid_from_key" ON "tax_rate"("tenant_id", "jurisdiction", "tax_category", "valid_from");

-- AddForeignKey
ALTER TABLE "catalog_item" ADD CONSTRAINT "catalog_item_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_tenant_id_price_list_id_fkey" FOREIGN KEY ("tenant_id", "price_list_id") REFERENCES "price_list"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_item"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tax_rate" ADD CONSTRAINT "tax_rate_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

ALTER TABLE catalog_item ADD CHECK (kind IN ('service', 'product', 'material', 'bundle'));
ALTER TABLE catalog_item ADD CHECK (kind <> 'service' OR duration_minutes > 0);
CREATE UNIQUE INDEX catalog_item_tenant_id_sku_key ON catalog_item (tenant_id, sku) WHERE sku IS NOT NULL;
CREATE UNIQUE INDEX catalog_item_tenant_id_barcode_key ON catalog_item (tenant_id, barcode) WHERE barcode IS NOT NULL;
CREATE UNIQUE INDEX price_list_tenant_id_currency_default_key ON price_list (tenant_id, currency) WHERE is_default;
ALTER TABLE price ADD CHECK (amount >= 0);
ALTER TABLE tax_rate ADD CHECK (rate >= 0 AND rate < 1);

SELECT apply_tenant_policy('catalog_item');
SELECT apply_tenant_policy('price_list');
SELECT apply_tenant_policy('price');
SELECT apply_tenant_policy('tax_rate');
