-- CreateTable
CREATE TABLE "appointment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "order_id" UUID,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'held',
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "hold_expires_at" TIMESTAMPTZ,
    "address_id" UUID,
    "location_id" UUID NOT NULL,
    "follow_up_of_id" UUID,
    "cancel_reason" TEXT,
    "departed_at" TIMESTAMPTZ,
    "arrived_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "appointment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_assignment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "is_lead" BOOLEAN NOT NULL DEFAULT false,
    "period" tstzrange NOT NULL,
    "is_blocking" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "appointment_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_off" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "decision" TEXT,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "time_off_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appointment_tenant_id_starts_at_idx" ON "appointment"("tenant_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointment_tenant_id_order_id_idx" ON "appointment"("tenant_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_tenant_id_id_key" ON "appointment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_assignment_tenant_id_id_key" ON "appointment_assignment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_assignment_tenant_id_appointment_id_employee_id_key" ON "appointment_assignment"("tenant_id", "appointment_id", "employee_id");

-- CreateIndex
CREATE INDEX "time_off_tenant_id_employee_id_starts_at_idx" ON "time_off"("tenant_id", "employee_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "time_off_tenant_id_id_key" ON "time_off"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "sales_order"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_address_id_fkey" FOREIGN KEY ("tenant_id", "address_id") REFERENCES "customer_address"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "location"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_tenant_id_follow_up_of_id_fkey" FOREIGN KEY ("tenant_id", "follow_up_of_id") REFERENCES "appointment"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment_assignment" ADD CONSTRAINT "appointment_assignment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment_assignment" ADD CONSTRAINT "appointment_assignment_tenant_id_appointment_id_fkey" FOREIGN KEY ("tenant_id", "appointment_id") REFERENCES "appointment"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointment_assignment" ADD CONSTRAINT "appointment_assignment_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_off" ADD CONSTRAINT "time_off_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_off" ADD CONSTRAINT "time_off_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_off" ADD CONSTRAINT "time_off_tenant_id_approved_by_fkey" FOREIGN KEY ("tenant_id", "approved_by") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

ALTER TABLE appointment ADD CHECK (kind IN ('on_site', 'on_premises', 'remote', 'reservation'));
ALTER TABLE appointment ADD CHECK (status IN ('held', 'scheduled', 'cancelled', 'en_route', 'arrived', 'in_progress', 'no_show', 'completed', 'incomplete'));
ALTER TABLE appointment ADD CHECK (ends_at > starts_at);
ALTER TABLE appointment ADD CHECK (status <> 'held' OR hold_expires_at IS NOT NULL);
ALTER TABLE appointment ADD CONSTRAINT appointment_on_site_address CHECK (kind <> 'on_site' OR address_id IS NOT NULL);
-- One employee is never at two blocking visits at once: double booking is refused by the database (MVP-B7).
ALTER TABLE appointment_assignment ADD CONSTRAINT appointment_assignment_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, period WITH &&) WHERE (is_blocking);
ALTER TABLE time_off ADD CHECK (kind IN ('vacation', 'sick', 'unpaid', 'other'));
ALTER TABLE time_off ADD CHECK (decision IN ('approved', 'rejected'));
ALTER TABLE time_off ADD CHECK (ends_at > starts_at);

SELECT apply_tenant_policy('appointment');
SELECT apply_tenant_policy('appointment_assignment');
SELECT apply_tenant_policy('time_off');
