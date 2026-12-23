-- CreateTable
CREATE TABLE "service_area" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "postal_codes" TEXT[],
    "travel_fee" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "service_area_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_area_tenant_id_id_key" ON "service_area"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "service_area_tenant_id_location_id_name_key" ON "service_area"("tenant_id", "location_id", "name");

-- AddForeignKey
ALTER TABLE "service_area" ADD CONSTRAINT "service_area_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "service_area" ADD CONSTRAINT "service_area_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B6.5.

-- Prisma's String[] is nullable in SQL; the docs say not null.
ALTER TABLE service_area ALTER COLUMN postal_codes SET NOT NULL;

SELECT apply_tenant_policy('service_area');
