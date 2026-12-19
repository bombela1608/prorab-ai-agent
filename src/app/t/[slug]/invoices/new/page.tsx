import type { Metadata } from "next";
import { NewInvoiceOrderDocument, NewInvoiceSettingDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { NewInvoice } from "./new-invoice";

export const metadata: Metadata = { title: t("invoices.newInvoice") };

/**
 * A new invoice: from an order that has something left to bill, also before its visit is finished (#235), with its
 * open lines filled in, or for a customer. Cost: `NewInvoiceSetting`, and `NewInvoiceOrder` for an order.
 */
export default async function NewInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "invoice.manage");
  const setting = await runOperation(context, NewInvoiceSettingDocument, {});
  const orderId = typeof query.order === "string" ? query.order : null;
  const order = orderId ? (await runOperation(context, NewInvoiceOrderDocument, { id: orderId })).order : null;
  return (
    <>
      <PageHeader title={t("invoices.newInvoice")} />
      <NewInvoice slug={slug} setting={setting} order={order} customerId={typeof query.customer === "string" ? query.customer : null} />
    </>
  );
}
