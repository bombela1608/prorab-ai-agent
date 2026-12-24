-- CreateTable
CREATE TABLE "skill" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_skill" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "certified_until" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "employee_skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_requirement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "catalog_item_id" UUID NOT NULL,
    "skill_id" UUID,
    "resource_kind" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "service_requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "shift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "skill_tenant_id_id_key" ON "skill"("tenant_id", "id");

-- Names are unique in a company without regard to case, so two saves of "Gas" and "gas" at once cannot both pass.
-- An index on an expression is not part of the Prisma schema.
CREATE UNIQUE INDEX "skill_tenant_id_lower_name_key" ON "skill"("tenant_id", lower("name"));

-- CreateIndex
CREATE UNIQUE INDEX "employee_skill_tenant_id_id_key" ON "employee_skill"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_skill_tenant_id_employee_id_skill_id_key" ON "employee_skill"("tenant_id", "employee_id", "skill_id");

-- CreateIndex
CREATE INDEX "service_requirement_tenant_id_catalog_item_id_idx" ON "service_requirement"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_requirement_tenant_id_id_key" ON "service_requirement"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "shift_tenant_id_employee_id_starts_at_idx" ON "shift"("tenant_id", "employee_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "shift_tenant_id_id_key" ON "shift"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "skill" ADD CONSTRAINT "skill_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skill" ADD CONSTRAINT "employee_skill_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skill" ADD CONSTRAINT "employee_skill_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skill" ADD CONSTRAINT "employee_skill_tenant_id_skill_id_fkey" FOREIGN KEY ("tenant_id", "skill_id") REFERENCES "skill"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "service_requirement" ADD CONSTRAINT "service_requirement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "service_requirement" ADD CONSTRAINT "service_requirement_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_item"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "service_requirement" ADD CONSTRAINT "service_requirement_tenant_id_skill_id_fkey" FOREIGN KEY ("tenant_id", "skill_id") REFERENCES "skill"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B6.

ALTER TABLE service_requirement ADD CHECK (num_nonnulls(skill_id, resource_kind) = 1);
ALTER TABLE service_requirement ADD CHECK (quantity > 0);
ALTER TABLE shift ADD CHECK (ends_at > starts_at);
-- Two shifts of one employee never overlap: shiftSave checks it first, the database refuses it in any case.
ALTER TABLE shift ADD CONSTRAINT shift_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, tstzrange(starts_at, ends_at) WITH &&);

SELECT apply_tenant_policy('skill');
SELECT apply_tenant_policy('employee_skill');
SELECT apply_tenant_policy('service_requirement');
SELECT apply_tenant_policy('shift');
