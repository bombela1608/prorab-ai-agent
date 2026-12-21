import Link from "next/link";
import { BarList, shareOf, type BarRow } from "@/ui/charts/bar-list";
import { DashboardBlock } from "@/ui/dashboard-block";
import { t } from "@/ui/messages";
import type { DashboardNumbersData } from "./dashboard-numbers";
import { leadsHref, stageListHref } from "./leads/lead-shared";

// The block "Leads by stage" of the start page (PILOT-F7.D6): one bar per stage of the first pipeline in its order,
// each the count of the leads list of that stage, with its share; a bar opens that list.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

const leads = (count: number) => (count === 1 ? t("start.leadsOne") : t("start.leadsMany", { count: String(count) }));

/** One row per stage, in the pipeline's order, each opening the leads list of its stage. */
export function pipelineRows(pipeline: NonNullable<DashboardNumbersData["pipeline"]>, slug: string): BarRow[] {
  const total = pipeline.reduce((sum, row) => sum + row.count, 0);
  return pipeline.map((row) => ({
    key: row.stage.id,
    name: row.stage.name,
    value: row.count,
    text: leads(row.count),
    share: shareOf(row.count, total),
    href: stageListHref(slug, row.stage.id),
  }));
}

/**
 * Leads by stage in a block of the dashboard, or the first step when there is no lead. `pipeline` null means the
 * numbers failed; the page shows the block only with lead.read.
 */
export function LeadsByStage({ pipeline, slug, className }: { pipeline: DashboardNumbersData["pipeline"] | null; slug: string; className?: string }) {
  const rows = pipeline ? pipelineRows(pipeline, slug) : null;
  return (
    <DashboardBlock
      title={t("start.leadsByStage")}
      href={leadsHref(slug)}
      state={rows ? "ready" : "error"}
      empty={
        rows && rows.every((row) => row.value === 0)
          ? {
              text: t("start.noLeads"),
              action: (
                <Link href={`${leadsHref(slug)}?lead=new`} className={BUTTON}>
                  {t("start.newLead")}
                </Link>
              ),
            }
          : null
      }
      className={className}
    >
      {rows && (
        <div className="p-4">
          <BarList rows={rows} title={t("start.leadsByStage")} nameHeader={t("start.stage")} valueHeader={t("start.leads")} shareHeader={t("start.share")} />
        </div>
      )}
    </DashboardBlock>
  );
}
