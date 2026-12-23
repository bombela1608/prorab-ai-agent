import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CustomerInvoicesDocument, CustomerOrdersDocument, CustomerPageDocument, RecordTasksDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { CUSTOMER_TABS, customerHref, TAB_PARAM, type CustomerTab } from "../customer-paths";
import { CustomerView } from "./customer-view";

export const metadata: Metadata = { title: t("customers.customerTitle") };

/**
 * One customer: contacts, addresses, orders, invoices, notes, open tasks and one history, newest first. The address of a
 * customer that was merged into another opens that one, on the same tab (PILOT-B9), when the person may read it.
 * Cost: `CustomerPage`, and `CustomerOrders`, `CustomerInvoices` and `RecordTasks` for a person who may read them.
 */
export default async function CustomerPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "customer.read");
  const asked = query[TAB_PARAM];
  const tab: CustomerTab = CUSTOMER_TABS.includes(asked as CustomerTab) ? (asked as CustomerTab) : "timeline";
  const can = (permission: string) => context.session.can(permission);
  const subject = { type: "CUSTOMER" as const, id };
  const [data, orders, invoices, tasks] = await Promise.all([
    runOperation(context, CustomerPageDocument, { id, subject }),
    can("order.read") ? runOperation(context, CustomerOrdersDocument, { customerId: id }) : null,
    can("invoice.read") ? runOperation(context, CustomerInvoicesDocument, { customerId: id }) : null,
    can("task.read") ? runOperation(context, RecordTasksDocument, { subject }) : null,
  ]);
  if (!data.customer) notFound();
  const target = data.customer.mergedInto;
  if (target) redirect(tab === asked ? `${customerHref(slug, target.id)}?${new URLSearchParams({ [TAB_PARAM]: tab })}` : customerHref(slug, target.id));
  return (
    <CustomerView
      key={data.customer.version}
      slug={slug}
      tab={tab}
      data={data}
      orders={orders?.orders ?? null}
      invoices={invoices?.invoices ?? null}
      tasks={tasks?.tasks ?? null}
      // eslint-disable-next-line react-hooks/purity -- the time of this page, so late tasks read the same on server and browser
      now={Date.now()}
    />
  );
}
