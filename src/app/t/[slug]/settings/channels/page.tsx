import type { Metadata } from "next";
import { ChannelsSettingsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { remindersOf, sendersOf } from "./channels-model";
import { ChannelsView } from "./channels-view";
import { CUSTOMER_MESSAGES_PERMISSION, customerMessagesOf } from "./customer-messages";
import { CustomerMessages } from "./customer-messages-view";

export const metadata: Metadata = { title: t("channels.title") };

/**
 * Settings → Channels (PILOT-F7, Messages): whether customers get messages at all, the company's number and mailbox, and
 * the reminders of visits and invoices.
 * Cost: `ChannelsSettings`, one operation.
 */
export default async function ChannelsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "channel.read");
  const { channels, settings, tenant } = await runOperation(context, ChannelsSettingsDocument, {});
  return (
    <>
      <PageHeader title={t("channels.title")} description={t("channels.description")} />
      <CustomerMessages initial={customerMessagesOf(settings)} canDecide={context.session.can(CUSTOMER_MESSAGES_PERMISSION)} />
      <ChannelsView senders={sendersOf(channels)} reminders={remindersOf(settings)} company={tenant.legalName} canManage={context.session.can("tenant.manage")} />
    </>
  );
}
