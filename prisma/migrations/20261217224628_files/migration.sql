-- AlterTable
ALTER TABLE "invoice" ADD COLUMN     "pdf_file_id" UUID;

-- CreateTable
CREATE TABLE "file_object" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum" TEXT,
    "scan_state" TEXT NOT NULL DEFAULT 'pending',
    "uploaded_by_type" TEXT NOT NULL,
    "uploaded_by_id" UUID,
    "retention_until" TIMESTAMPTZ,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "file_object_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'internal',
    "added_by_type" TEXT NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "attachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_object_tenant_id_id_key" ON "file_object"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "file_object_tenant_id_storage_key_key" ON "file_object"("tenant_id", "storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "attachment_tenant_id_id_key" ON "attachment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attachment_tenant_id_subject_type_subject_id_file_id_key" ON "attachment"("tenant_id", "subject_type", "subject_id", "file_id");

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_pdf_file_id_fkey" FOREIGN KEY ("tenant_id", "pdf_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "file_object" ADD CONSTRAINT "file_object_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

ALTER TABLE file_object ADD CHECK (scan_state IN ('pending', 'clean', 'rejected'));
ALTER TABLE file_object ADD CHECK (uploaded_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));
ALTER TABLE file_object ADD CHECK (size_bytes >= 0);
ALTER TABLE attachment ADD CHECK (visibility IN ('internal', 'customer'));
ALTER TABLE attachment ADD CHECK (added_by_type IN ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system'));

SELECT apply_tenant_policy('file_object');
SELECT apply_tenant_policy('attachment');
