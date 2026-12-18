import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvoiceOrderFilesDocument, InvoicePageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { InvoiceView } from "./invoice-view";

export const metadata: Metadata = { title: t("invoices.title") };

/**
 * One invoice: its document, money and sending, and the steps its status allows: edit, issue and send, discard, send
 * again, void. Cost: `InvoicePage`, and `InvoiceOrderFiles` for an invoice of an order.
 */
export default async function InvoicePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "invoice.read");
  const data = await runOperation(context, InvoicePageDocument, { id });
  if (!data.invoice) notFound();
  // The photos of its order, which the specialist added during the visit.
  const files =
    data.invoice.order && context.session.can("file.read")
      ? (await runOperation(context, InvoiceOrderFilesDocument, { subject: { type: "SALES_ORDER", id: data.invoice.order.id } })).attachments.nodes
      : [];
  const can = (permission: string) => context.session.can(permission);
  return (
    <InvoiceView
      key={data.invoice.version}
      slug={slug}
      data={data}
      files={files}
      now={new Date().getTime()}
      can={{
        manage: can("invoice.manage"),
        issue: can("invoice.issue"),
        void: can("invoice.void"),
        order: can("order.read"),
        customer: can("customer.read"),
        locations: can("location.manage"),
        collect: can("payment.collect"),
        refund: can("payment.refund"),
      }}
    />
  );
}
