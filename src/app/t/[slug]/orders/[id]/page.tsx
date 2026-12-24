import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrderFilesDocument, OrderPageDocument, RecordTasksDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { orderHref, PLAN_PARAM, PLAN_VISIT } from "../order-paths";
import { OrderView } from "./order-view";

export const metadata: Metadata = { title: t("orders.orderTitle") };

/**
 * One order: who it is for, what was agreed, its visits, money, files, notes and history, and the next step.
 * Cost: `OrderPage`, and `OrderFiles` and `RecordTasks` for a person who may read files and tasks, all at the same time.
 * `?plan=visit` opens "Plan visit" at once, as an accepted quote leads here (PILOT-F4).
 */
export default async function OrderPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params;
  const planNow = (await searchParams)[PLAN_PARAM] === PLAN_VISIT;
  const context = await requireStaff(slug, "order.read");
  const subject = { type: "SALES_ORDER" as const, id };
  const [data, files, tasks] = await Promise.all([
    runOperation(context, OrderPageDocument, { id, subject }),
    context.session.can("file.read") ? runOperation(context, OrderFilesDocument, { subject }) : null,
    context.session.can("task.read") ? runOperation(context, RecordTasksDocument, { subject }) : null,
  ]);
  if (!data.order) notFound();
  return (
    <OrderView
      key={data.order.version}
      slug={slug}
      data={data}
      files={files?.attachments.nodes ?? []}
      tasks={tasks?.tasks ?? null}
      planNow={planNow ? orderHref(slug, id) : null}
      // eslint-disable-next-line react-hooks/purity -- the time of this page, so late tasks read the same on server and browser
      now={Date.now()}
    />
  );
}
