import type { Metadata } from "next";
import { AssistantDocumentsDocument, AssistantResultsDocument, AssistantTimeZoneDocument, AssistantHoursDocument, AssistantRunningDocument, AssistantServicesDocument, AssistantSettingsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { hasOpenDay, type ReadinessFacts } from "./assistant-parts";
import { AssistantView } from "./assistant-view";
import { resultsPeriod } from "./results-parts";

export const metadata: Metadata = { title: t("assistant.title") };

/** The test chat shows a card in the time zone that the card names; this is only for a card without one. */
const FALLBACK_TIME_ZONE = "UTC";

/** A document that AI can read: its current version is published. */
const READABLE = "PUBLISHED";

/**
 * What the list before switching on needs (PILOT-F3.4), read only while AI is off. A part the person may not read is
 * null. The first 100 services and documents are enough to tell what is missing.
 */
async function readinessFacts(context: Awaited<ReturnType<typeof requireStaff>>): Promise<ReadinessFacts> {
  const can = (permission: string) => context.session.can(permission);
  const [services, hours, documents] = await Promise.all([
    can("catalog.read") ? runOperation(context, AssistantServicesDocument, {}) : null,
    can("location.read") ? runOperation(context, AssistantHoursDocument, {}) : null,
    can("knowledge.read") ? runOperation(context, AssistantDocumentsDocument, {}) : null,
  ]);
  return {
    services: services?.catalogItems.nodes.map((item) => ({ name: item.name, priced: Number(item.basePrice?.amount ?? 0) > 0, place: item.place ?? null })) ?? null,
    openingHours: hours ? hours.locations.nodes.some((location) => !location.archivedAt && hasOpenDay(location.businessHours)) : null,
    documents: documents ? documents.knowledgeDocuments.nodes.filter((document) => document.current?.status === READABLE).length : null,
  };
}

/**
 * The AI assistant of the company (PILOT-F3.2). A company has one, made with the company and switched off.
 * Cost: `AssistantSettings`, `AssistantResults`, `AssistantRunning` for a person who may read conversations, and while AI is off the three
 * queries of the list before switching on, each for a person who may read its part, and `AssistantTimeZone` for a person
 * who may use the test chat. A question of the test chat sends `AssistantTry`.
 */
export default async function AssistantPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "ai.read");
  const { aiAgents } = await runOperation(context, AssistantSettingsDocument, {});
  const running = context.session.can("conversation.read") ? ((await runOperation(context, AssistantRunningDocument, {})).conversations.totalCount ?? null) : null;
  const { aiResults } = await runOperation(context, AssistantResultsDocument, { period: resultsPeriod() });
  const readiness = aiAgents[0].enabled ? null : await readinessFacts(context);
  const canManage = context.session.can("ai.manage");
  const timeZone = canManage && context.session.can("tenant.read") ? (await runOperation(context, AssistantTimeZoneDocument, {})).tenant.timeZone : FALLBACK_TIME_ZONE;
  const base = `/t/${encodeURIComponent(slug)}/settings`;
  return (
    <>
      <PageHeader title={t("assistant.title")} description={t("assistant.description")} />
      <AssistantView
        agent={aiAgents[0]}
        running={running}
        results={aiResults}
        readiness={readiness}
        canManage={canManage}
        timeZone={timeZone}
        links={{ knowledge: `${base}/knowledge`, website: `${base}/assistant/website`, services: `/t/${encodeURIComponent(slug)}/services`, locations: `${base}/locations` }}
      />
    </>
  );
}
