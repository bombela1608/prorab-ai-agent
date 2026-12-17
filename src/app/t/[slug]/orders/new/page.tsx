import type { Metadata } from "next";
import { NewOrderCustomerDocument, NewOrderLeadDocument, NewOrderSettingDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { NewOrderForm } from "./new-order-form";

export const metadata: Metadata = { title: t("newOrder.title") };

const text = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : null);

/**
 * A new order on one page: customer, address, services and time. It can start with a customer, or from a lead.
 * Cost: `NewOrderSetting`, and `NewOrderCustomer` or `NewOrderLead` when the page starts with one.
 */
export default async function NewOrderPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "order.manage");
  const customerId = text(query.customer);
  const leadId = text(query.lead);
  const [setting, customer, lead] = await Promise.all([
    runOperation(context, NewOrderSettingDocument, {}),
    customerId && context.session.can("customer.read") ? runOperation(context, NewOrderCustomerDocument, { id: customerId }) : null,
    leadId && context.session.can("lead.read") ? runOperation(context, NewOrderLeadDocument, { id: leadId }) : null,
  ]);
  return (
    <>
      <PageHeader title={t("newOrder.title")} />
      <NewOrderForm slug={slug} setting={setting} customer={customer?.customer ?? lead?.lead?.customer ?? null} lead={lead?.lead ?? null} />
    </>
  );
}
