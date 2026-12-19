-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "recipient_type" TEXT NOT NULL,
    "recipient_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "subject_type" TEXT,
    "subject_id" UUID,
    "dedup_key" TEXT NOT NULL,
    "send_after" TIMESTAMPTZ,
    "sending_at" TIMESTAMPTZ,
    "sent_at" TIMESTAMPTZ,
    "failed_at" TIMESTAMPTZ,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preference" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID,
    "customer_id" UUID,
    "topic" TEXT NOT NULL,
    "channels" TEXT[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_tenant_id_recipient_id_created_at_idx" ON "notification"("tenant_id", "recipient_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_tenant_id_id_key" ON "notification"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_tenant_id_dedup_key_recipient_id_channel_key" ON "notification"("tenant_id", "dedup_key", "recipient_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_tenant_id_id_key" ON "notification_preference"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "membership"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Rules that Prisma cannot express, as in docs/data-model/schema.sql. PILOT-B10.
ALTER TABLE notification_preference ALTER COLUMN channels SET NOT NULL;
ALTER TABLE notification ADD CHECK (recipient_type IN ('membership', 'customer'));
ALTER TABLE notification ADD CHECK (channel IN ('in_app', 'email', 'sms', 'push'));
ALTER TABLE notification_preference ADD CHECK (num_nonnulls(membership_id, customer_id) = 1);

-- One choice per topic for each member and each customer.
CREATE UNIQUE INDEX notification_preference_tenant_id_membership_id_topic_key ON notification_preference (tenant_id, membership_id, topic) WHERE membership_id IS NOT NULL;
CREATE UNIQUE INDEX notification_preference_tenant_id_customer_id_topic_key ON notification_preference (tenant_id, customer_id, topic) WHERE customer_id IS NOT NULL;

-- The emails that the worker sends next, in each company.
CREATE INDEX notification_tenant_id_send_after_idx ON notification (tenant_id, send_after) WHERE channel = 'email' AND sent_at IS NULL AND failed_at IS NULL;

SELECT apply_tenant_policy('notification');
SELECT apply_tenant_policy('notification_preference');
