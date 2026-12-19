-- CreateTable
CREATE TABLE "knowledge_document" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "current_version_id" UUID,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "knowledge_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_document_version" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "file_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'uploaded',
    "checksum" TEXT NOT NULL,
    "error" TEXT,
    "uploaded_by" UUID NOT NULL,
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "knowledge_document_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunk" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "heading" TEXT,
    "content" TEXT NOT NULL,
    "search" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(heading, '') || ' ' || content)) STORED,
    "embedding" vector(1024) NOT NULL,
    "embedding_model" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_chunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_tenant_id_id_key" ON "knowledge_document"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_tenant_id_title_key" ON "knowledge_document"("tenant_id", "title");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_version_tenant_id_id_key" ON "knowledge_document_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_version_tenant_id_document_id_version_no_key" ON "knowledge_document_version"("tenant_id", "document_id", "version_no");

-- CreateIndex
CREATE INDEX "knowledge_chunk_search_idx" ON "knowledge_chunk" USING GIN ("search");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunk_tenant_id_id_key" ON "knowledge_chunk"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunk_tenant_id_version_id_position_key" ON "knowledge_chunk"("tenant_id", "version_id", "position");

-- AddForeignKey
ALTER TABLE "knowledge_document" ADD CONSTRAINT "knowledge_document_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_version" ADD CONSTRAINT "knowledge_document_version_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_version" ADD CONSTRAINT "knowledge_document_version_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "knowledge_document"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_version" ADD CONSTRAINT "knowledge_document_version_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_version" ADD CONSTRAINT "knowledge_document_version_tenant_id_uploaded_by_fkey" FOREIGN KEY ("tenant_id", "uploaded_by") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "knowledge_document_version"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;



-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B2.

ALTER TABLE knowledge_document ADD CHECK (audience IN ('customer', 'staff'));
ALTER TABLE knowledge_document_version ADD CHECK (status IN ('uploaded', 'processing', 'failed', 'published', 'in_review', 'archived'));
ALTER TABLE knowledge_document_version ADD CHECK (error IN ('no_text', 'password', 'damaged', 'too_long', 'service_unavailable'));

-- One published version per document: a replacement archives the old one in the transaction that publishes the new one.
CREATE UNIQUE INDEX knowledge_document_version_published_key ON knowledge_document_version (tenant_id, document_id) WHERE status = 'published';

-- No vector index: each search reads all passages of one company and audience (PILOT-B2, Decided), because an index over
-- all companies could return too few passages after the filter for one company.

-- knowledge_document.current_version_id has no foreign key, unlike schema.sql: the purge deletes company tables in the
-- order of their references, and two tables that reference each other have no such order. Commands keep it right.

SELECT apply_tenant_policy('knowledge_document');
SELECT apply_tenant_policy('knowledge_document_version');
-- Passages are never changed, only inserted and deleted with their version.
SELECT apply_tenant_policy('knowledge_chunk', false);
GRANT DELETE ON knowledge_chunk TO app_runtime;
