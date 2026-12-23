-- PILOT-B7: sign-ins of customers to the portal of a company.

-- AlterTable
ALTER TABLE "auth_token" ADD COLUMN "browser_hash" TEXT,
ADD COLUMN "code_hash" TEXT,
ADD COLUMN "email" TEXT;

-- CreateTable
CREATE TABLE "customer_account" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "secret_hash" TEXT,
    "terms_version" TEXT NOT NULL,
    "terms_accepted_at" TIMESTAMPTZ NOT NULL,
    "email_verified_at" TIMESTAMPTZ,
    "disabled_at" TIMESTAMPTZ,
    "sessions_ended_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_account_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_account_tenant_id_customer_id_idx" ON "customer_account"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_account_tenant_id_id_key" ON "customer_account"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_account_tenant_id_email_key" ON "customer_account"("tenant_id", "email");

-- AddForeignKey
ALTER TABLE "customer_account" ADD CONSTRAINT "customer_account_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "customer_account" ADD CONSTRAINT "customer_account_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in docs/data-model/schema.sql.

-- The email is stored in lower case, as normalEmail makes it.
ALTER TABLE customer_account ADD CHECK (email = lower(email));
-- A token of a customer's sign-in names its company and its address.
ALTER TABLE auth_token ADD CHECK (subject_type <> 'customer_account' OR (tenant_id IS NOT NULL AND email IS NOT NULL));

SELECT apply_tenant_policy('customer_account');
