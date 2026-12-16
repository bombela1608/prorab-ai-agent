-- Extensions that the data model needs: btree_gist for exclusion constraints, vector for search by meaning.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS vector;

-- Made without the reference to tenant and without a policy. MVP-B2 adds both.
-- CreateTable
CREATE TABLE "idempotency_record" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response" JSONB,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "idempotency_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idempotency_record_tenant_id_expires_at_idx" ON "idempotency_record"("tenant_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_record_tenant_id_id_key" ON "idempotency_record"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_record_tenant_id_actor_id_key_key" ON "idempotency_record"("tenant_id", "actor_id", "key");
