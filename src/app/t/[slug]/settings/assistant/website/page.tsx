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
 * The chat on the company's website (PILOT-F3.3): its settings, the line of code and whether it was seen on a website
 * in the last 24 hours. A company has one widget; before it is saved there is no code. Cost: `WebsiteChat`.
 */
export default async function WebsiteChatPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "channel.read");
  const { channels, tenant } = await runOperation(context, WebsiteChatDocument, {});
  const widget = channels.find((channel) => channel.kind === "WEB") ?? null;
  return (
    <>
      <PageHeader title={t("website.title")} description={t("website.description")} />
      <WebsiteView
        widget={widget}
        companyName={tenant.legalName}
        timeZone={tenant.timeZone}
        widgetOrigin={widgetOrigin()}
        defaultColor={DEFAULT_COLOR}
        canManage={context.session.can("channel.manage")}
        // eslint-disable-next-line react-hooks/purity -- the time of this page, so "seen" reads the same on server and browser
        now={Date.now()}
      />
    </>
  );
}
