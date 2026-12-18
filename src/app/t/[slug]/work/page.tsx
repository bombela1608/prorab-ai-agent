import type { Metadata } from "next";
import { requireStaff } from "@/platform/pages";
import { t } from "@/ui/messages";
import { myVisits } from "./load";
import { WorkList } from "./work-list";

export const metadata: Metadata = { title: t("work.title") };

/**
 * The first page of a specialist: their visits of today and the next 7 days, then the finished ones (MVP-F8).
 * Cost: `WorkSetting` and `WorkVisits`.
 */
export default async function WorkPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "work.perform");
  const { zone, employeeId, memberId, visits } = await myVisits(context);
  // The time of the data, which the page shows when it opens again without a connection.
  const loadedAt = new Date().toISOString();
  return <WorkList slug={slug} zone={zone} linked={employeeId !== null} visits={visits} memberId={memberId} loadedAt={loadedAt} />;
}
