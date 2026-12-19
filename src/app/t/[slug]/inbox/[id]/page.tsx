import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InboxConversationDocument, InboxCustomerDocument, InboxListDocument, InboxWaitingCountDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { ConversationView } from "../conversation-view";
import { CustomerPanel } from "../customer-panel";
import { AI_ANSWERS, VIEW_PARAM, viewOf, viewQuery } from "../inbox-shared";
import { InboxView } from "../inbox-view";

export const metadata: Metadata = { title: t("inbox.title") };

/**
 * One conversation of the inbox beside the list of its view, with the customer.
 * Cost: `InboxList`, `InboxWaitingCount` and `InboxConversation`, and `InboxCustomer` for a linked customer.
 */
export default async function ConversationPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params;
  const view = viewOf((await searchParams)[VIEW_PARAM]);
  const context = await requireStaff(slug, "conversation.read");
  const can = (permission: string) => context.session.can(permission);
  const memberId = context.session.actor.id ?? "";
  const { filter, sort } = viewQuery(view, memberId);
  const [list, waiting, detail] = await Promise.all([
    runOperation(context, InboxListDocument, { filter, sort }),
    runOperation(context, InboxWaitingCountDocument, {}),
    runOperation(context, InboxConversationDocument, { id }),
  ]);
  const conversation = detail.conversation;
  if (!conversation) notFound();
  const customer = conversation.customer && can("customer.read") ? await runOperation(context, InboxCustomerDocument, { customerId: conversation.customer.id }) : null;
  const timeZone = detail.tenant.timeZone;

  return (
    <>
      <PageHeader title={t("inbox.title")} />
      <InboxView
        slug={slug}
        view={view}
        memberId={memberId}
        initial={list.conversations}
        waiting={waiting.conversations.totalCount ?? 0}
        selectedId={conversation.id}
        detail={
          <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
            <ConversationView
              slug={slug}
              view={view}
              memberId={memberId}
              timeZone={timeZone}
              conversation={conversation}
              messages={detail.messages}
              aiAvailable={AI_ANSWERS}
              canReply={can("conversation.reply")}
            />
            <CustomerPanel
              slug={slug}
              view={view}
              timeZone={timeZone}
              conversation={conversation}
              customer={customer}
              canReply={can("conversation.reply")}
              canOrder={can("order.manage")}
              canLead={can("lead.manage")}
              canCustomer={can("customer.manage")}
            />
          </div>
        }
      />
    </>
  );
}
