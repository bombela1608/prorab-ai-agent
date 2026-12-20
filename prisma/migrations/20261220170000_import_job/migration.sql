-- CreateTable
CREATE TABLE "import_job" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "file_id" UUID NOT NULL,
    "mapping" JSONB NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "known" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "report_file_id" UUID,
    "finished_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "import_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_job_row" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "line" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_job_row_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "import_job_tenant_id_id_key" ON "import_job"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_job_row_tenant_id_id_key" ON "import_job_row"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_job_row_tenant_id_job_id_line_key" ON "import_job_row"("tenant_id", "job_id", "line");

-- AddForeignKey
ALTER TABLE "import_job" ADD CONSTRAINT "import_job_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "import_job" ADD CONSTRAINT "import_job_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "import_job" ADD CONSTRAINT "import_job_tenant_id_report_file_id_fkey" FOREIGN KEY ("tenant_id", "report_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "import_job_row" ADD CONSTRAINT "import_job_row_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "import_job_row" ADD CONSTRAINT "import_job_row_tenant_id_job_id_fkey" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "import_job"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;




-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B9.

ALTER TABLE import_job ADD CHECK (kind IN ('customer', 'catalog_item', 'order_history'));
ALTER TABLE import_job ADD CHECK (processed = imported + known + rejected AND processed <= total);
ALTER TABLE import_job_row ADD CHECK (reason IN ('known', 'name_missing', 'contact_missing', 'phone_invalid', 'email_invalid', 'address_incomplete', 'too_long', 'file_refused', 'too_many', 'failed'));

-- One import runs at a time in a company: a second one gets CONFLICT `import_running`.
CREATE UNIQUE INDEX import_job_running_key ON import_job (tenant_id) WHERE finished_at IS NULL;

SELECT apply_tenant_policy('import_job');
-- The rows of the report are only inserted.
SELECT apply_tenant_policy('import_job_row', false);
