import type { Metadata } from "next";
import { MessagesSquare } from "lucide-react";
import { InboxListDocument, InboxWaitingCountDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { VIEW_PARAM, viewOf, viewQuery } from "./inbox-shared";
import { InboxView } from "./inbox-view";

export const metadata: Metadata = { title: t("inbox.title") };

/**
 * The inbox of PILOT-F2: one view of the conversations, "Waiting" first.
 * Cost: `InboxList` and `InboxWaitingCount`.
 */
export default async function InboxPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const view = viewOf((await searchParams)[VIEW_PARAM]);
  const context = await requireStaff(slug, "conversation.read");
  const memberId = context.session.actor.id ?? "";
  const { filter, sort } = viewQuery(view, memberId);
  const [list, waiting] = await Promise.all([runOperation(context, InboxListDocument, { filter, sort }), runOperation(context, InboxWaitingCountDocument, {})]);
  return (
    <>
      <PageHeader title={t("inbox.title")} />
      <InboxView
        slug={slug}
        view={view}
        memberId={memberId}
        initial={list.conversations}
        waiting={waiting.conversations.totalCount ?? 0}
        selectedId={null}
        detail={<EmptyState icon={<MessagesSquare size={32} />} title={t("inbox.choose")} />}
      />
    </>
  );
}
