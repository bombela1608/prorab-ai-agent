-- PILOT-B3.6: the chat that booked an order.
ALTER TABLE "sales_order" ADD COLUMN "conversation_id" UUID;

CREATE INDEX "sales_order_tenant_id_conversation_id_idx" ON "sales_order"("tenant_id", "conversation_id");

ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversation"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
