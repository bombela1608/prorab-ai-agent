import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvoiceOrderFilesDocument, InvoicePageDocument, RecordTasksDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { InvoiceView } from "./invoice-view";

export const metadata: Metadata = { title: t("invoices.title") };

/**
 * One invoice: its document, money and sending, and the steps its status allows: edit, issue and send, discard, send
 * again, void. Cost: `InvoicePage` and, at the same time, `RecordTasks` for a person who may read tasks; then
 * `InvoiceOrderFiles` for an invoice of an order.
 */
export default async function InvoicePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "invoice.read");
  const [data, tasks] = await Promise.all([
    runOperation(context, InvoicePageDocument, { id }),
    context.session.can("task.read") ? runOperation(context, RecordTasksDocument, { subject: { type: "INVOICE", id } }) : null,
  ]);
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
      tasks={tasks?.tasks ?? null}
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
        payments: can("payment.read"),
      }}
    />
  );
}
