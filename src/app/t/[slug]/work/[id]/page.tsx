import type { Metadata } from "next";
import { WorkOrderExtrasDocument, WorkSettingDocument, WorkVisitDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { extrasOpen, isMine } from "../work-model";
import { WorkVisitView } from "./work-visit-view";

export const metadata: Metadata = { title: t("work.title") };

/**
 * One visit of a specialist with one large button for the next step (MVP-F8). A visit that is no longer theirs says so.
 * Cost: `WorkSetting` and `WorkVisit`; `WorkOrderExtras` once the visit has started, on its day.
 */
export default async function WorkVisitPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "work.perform");
  const [setting, loaded] = await Promise.all([runOperation(context, WorkSettingDocument, {}), runOperation(context, WorkVisitDocument, { id })]);
  const visit = loaded.appointment && isMine(loaded.appointment, setting.me.employee?.id ?? null) ? loaded.appointment : null;
  const zone = setting.tenant.timeZone;
  const extras = visit?.order && extrasOpen(visit, zone, new Date()) ? await runOperation(context, WorkOrderExtrasDocument, { orderId: visit.order.id }) : null;
  return <WorkVisitView slug={slug} zone={zone} visit={visit} extras={extras} memberId={setting.me.id} loadedAt={new Date().toISOString()} />;
}
