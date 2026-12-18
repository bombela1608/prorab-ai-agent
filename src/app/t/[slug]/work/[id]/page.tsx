import type { Metadata } from "next";
import { WorkSettingDocument, WorkVisitDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { isMine } from "../work-model";
import { WorkVisitView } from "./work-visit-view";

export const metadata: Metadata = { title: t("work.title") };

/**
 * One visit of a specialist with one large button for the next step (MVP-F8). A visit that is no longer theirs says so.
 * Cost: `WorkSetting` and `WorkVisit`.
 */
export default async function WorkVisitPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "work.perform");
  const [setting, loaded] = await Promise.all([runOperation(context, WorkSettingDocument, {}), runOperation(context, WorkVisitDocument, { id })]);
  const visit = loaded.appointment && isMine(loaded.appointment, setting.me.employee?.id ?? null) ? loaded.appointment : null;
  return <WorkVisitView slug={slug} zone={setting.tenant.timeZone} visit={visit} />;
}
