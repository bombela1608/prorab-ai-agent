-- PILOT-B3.5, review of #686: the cost that a running answer of AI may still spend. Mirrors docs/data-model/schema.sql.

-- CreateTable
CREATE TABLE "ai_cost_hold" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "amount_micros" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_cost_hold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_cost_hold_tenant_id_id_key" ON "ai_cost_hold"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "ai_cost_hold_tenant_id_created_at_idx" ON "ai_cost_hold"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "ai_cost_hold" ADD CONSTRAINT "ai_cost_hold_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

SELECT apply_tenant_policy('ai_cost_hold');
