import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CustomerInvoicesDocument, CustomerOrdersDocument, CustomerPageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { CUSTOMER_TABS, TAB_PARAM, type CustomerTab } from "../customer-paths";
import { CustomerView } from "./customer-view";

export const metadata: Metadata = { title: t("customers.customerTitle") };

/**
 * One customer: contacts, addresses, orders, invoices, notes and one history, newest first.
 * Cost: `CustomerPage`, and `CustomerOrders` and `CustomerInvoices` for a person who may read them.
 */
export default async function CustomerPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "customer.read");
  const asked = query[TAB_PARAM];
  const tab: CustomerTab = CUSTOMER_TABS.includes(asked as CustomerTab) ? (asked as CustomerTab) : "timeline";
  const can = (permission: string) => context.session.can(permission);
  const [data, orders, invoices] = await Promise.all([
    runOperation(context, CustomerPageDocument, { id, subject: { type: "CUSTOMER", id } }),
    can("order.read") ? runOperation(context, CustomerOrdersDocument, { customerId: id }) : null,
    can("invoice.read") ? runOperation(context, CustomerInvoicesDocument, { customerId: id }) : null,
  ]);
  if (!data.customer) notFound();
  return <CustomerView key={data.customer.version} slug={slug} tab={tab} data={data} orders={orders?.orders ?? null} invoices={invoices?.invoices ?? null} />;
}
