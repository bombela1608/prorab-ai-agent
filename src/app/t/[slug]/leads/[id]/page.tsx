import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LeadPageDocument, RecordTasksDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { leadName } from "../lead-shared";
import { LeadView } from "./lead-view";

export const metadata: Metadata = { title: t("leads.leadTitle") };

/**
 * One lead: its data, the customer its phone or email belongs to, notes and history, and the moves of its menu.
 * Cost: `LeadPage`, and `RecordTasks` for a person who may read tasks, at the same time; the browser then asks
 * `KnownCustomer` for a lead without a customer.
 */
export default async function LeadPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "lead.read");
  const subject = { type: "LEAD" as const, id };
  const [data, tasks] = await Promise.all([
    runOperation(context, LeadPageDocument, { id, subject }),
    context.session.can("task.read") ? runOperation(context, RecordTasksDocument, { subject }) : null,
  ]);
  if (!data.lead) notFound();
  return (
    <LeadView
      // A new version of the lead starts the page again, so the form shows the saved values.
      key={data.lead.version}
      slug={slug}
      title={leadName(data.lead)}
      data={data}
      tasks={tasks?.tasks ?? null}
      // eslint-disable-next-line react-hooks/purity -- the time of this page, so ages read the same on server and browser
      now={Date.now()}
    />
  );
}
