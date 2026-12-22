-- PILOT-B8 part 1: messages of the system to customers, with their consent. See docs/data-model/04-crm.md#consent and
-- docs/data-model/12-automation-and-integrations.md#notification.

-- Raised to end the unsubscribe links of a customer.
ALTER TABLE "customer" ADD COLUMN "link_version" INTEGER NOT NULL DEFAULT 1;

-- The id of the message at the SMS or email service, so a send that was cut off is not sent twice.
ALTER TABLE "notification" ADD COLUMN "provider_ref" TEXT;

CREATE TABLE "consent" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "channel" TEXT,
    "granted_at" TIMESTAMPTZ,
    "withdrawn_at" TIMESTAMPTZ,
    "evidence" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "consent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "consent_purpose_check" CHECK ("purpose" IN ('service', 'reminder', 'marketing', 'recording', 'location')),
    CONSTRAINT "consent_channel_check" CHECK ("channel" IN ('email', 'sms', 'phone', 'whatsapp', 'facebook', 'push')),
    -- A row either gives or takes back the consent.
    CONSTRAINT "consent_granted_or_withdrawn" CHECK (("granted_at" IS NULL) <> ("withdrawn_at" IS NULL))
);

CREATE UNIQUE INDEX "consent_tenant_id_id_key" ON "consent"("tenant_id", "id");
CREATE INDEX "consent_tenant_id_customer_id_purpose_channel_idx" ON "consent"("tenant_id", "customer_id", "purpose", "channel");

ALTER TABLE "consent" ADD CONSTRAINT "consent_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "consent" ADD CONSTRAINT "consent_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

SELECT apply_tenant_policy('consent');
