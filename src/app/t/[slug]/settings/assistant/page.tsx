import type { Metadata } from "next";
import { AssistantRunningDocument, AssistantSettingsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { AssistantView } from "./assistant-view";

export const metadata: Metadata = { title: t("assistant.title") };

/**
 * The AI assistant of the company (PILOT-F3.2). A company has one, made with the company and switched off.
 * Cost: `AssistantSettings`, and `AssistantRunning` for a person who may read conversations.
 */
export default async function AssistantPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "ai.read");
  const { aiAgents } = await runOperation(context, AssistantSettingsDocument, {});
  const running = context.session.can("conversation.read") ? ((await runOperation(context, AssistantRunningDocument, {})).conversations.totalCount ?? null) : null;
  const base = `/t/${encodeURIComponent(slug)}/settings`;
  return (
    <>
      <PageHeader title={t("assistant.title")} description={t("assistant.description")} />
      <AssistantView agent={aiAgents[0]} running={running} canManage={context.session.can("ai.manage")} links={{ knowledge: `${base}/knowledge`, website: `${base}/assistant/website` }} />
    </>
  );
}
