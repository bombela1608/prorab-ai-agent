import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrderFilesDocument, OrderPageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { OrderView } from "./order-view";

export const metadata: Metadata = { title: t("orders.orderTitle") };

/**
 * One order: who it is for, what was agreed, its visits, money, files, notes and history, and the next step.
 * Cost: `OrderPage`, and `OrderFiles` for a person who may read files.
 */
export default async function OrderPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "order.read");
  const subject = { type: "SALES_ORDER" as const, id };
  const [data, files] = await Promise.all([runOperation(context, OrderPageDocument, { id, subject }), context.session.can("file.read") ? runOperation(context, OrderFilesDocument, { subject }) : null]);
  if (!data.order) notFound();
  return <OrderView key={data.order.version} slug={slug} data={data} files={files?.attachments.nodes ?? []} />;
}
