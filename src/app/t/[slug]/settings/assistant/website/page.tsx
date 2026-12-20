import type { Metadata } from "next";
import { WebsiteChatDocument } from "@/generated/graphql/staff";
import { DEFAULT_COLOR } from "@/modules/conversations/frame";
import { widgetOrigin } from "@/platform/hosts";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { WebsiteView } from "./website-view";

export const metadata: Metadata = { title: t("website.title") };

/**
 * The website settings of the assistant (PILOT-F3.3): allowed websites, greeting, main color, the code for the website
 * and whether the chat was seen there. A company has one widget; the first save creates it with its key.
 * Cost: `WebsiteChat`.
 */
export default async function WebsitePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "channel.read");
  const { channels, tenant } = await runOperation(context, WebsiteChatDocument, {});
  const widget = channels.find((channel) => channel.kind === "WEB") ?? null;
  return (
    <>
      <PageHeader title={t("website.title")} description={t("website.description")} />
      <WebsiteView widget={widget} canManage={context.session.can("channel.manage")} widgetOrigin={widgetOrigin()} defaultColor={DEFAULT_COLOR} zone={tenant.timeZone} now={new Date().getTime()} />
    </>
  );
}
