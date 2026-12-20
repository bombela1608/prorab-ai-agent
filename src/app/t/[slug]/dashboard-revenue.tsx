import Link from "next/link";
import { BarChart, type Bar } from "@/ui/charts/bar-chart";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatCalendarDate, formatMoney, formatShortCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";
import type { DashboardNumbersData } from "./dashboard-numbers";

// The block "Revenue" of the start page (PILOT-F7.D3): bars of the last 8 weeks from `weeks` of ownerDashboard, read
// with the query of the Payments list, this week marked.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/** The bars of the weeks; the last week is this one. Null when the person may not open the payments. */
export function revenueBars(weeks: DashboardNumbersData["weeks"]): Bar[] | null {
  if (weeks.length === 0 || weeks.some((week) => !week.revenue)) return null;
  return weeks.map((week, index) => ({
    key: week.start,
    label: formatShortCalendarDate(week.start),
    name: t("start.weekOfDate", { date: formatCalendarDate(week.start) }),
    value: Number(week.revenue!.amount),
    text: formatMoney(week.revenue!.amount, week.revenue!.currency),
    current: index === weeks.length - 1,
  }));
}

/**
 * Revenue by week in a block of the dashboard, or the first step when nothing was paid yet. Nothing for a person who
 * may not see payments; `weeks` null means the numbers failed. `invoices` says whether the person may open the
 * invoices, so the first step links there only then.
 */
export function RevenueByWeek({ weeks, base, allowed, invoices, className }: { weeks: DashboardNumbersData["weeks"] | null; base: string; allowed: boolean; invoices: boolean; className?: string }) {
  const bars = weeks ? revenueBars(weeks) : null;
  return (
    <DashboardBlock
      title={t("start.revenueByWeek")}
      href={`${base}/payments`}
      allowed={allowed && (weeks === null || bars !== null)}
      state={weeks ? "ready" : "error"}
      empty={
        bars && bars.every((bar) => bar.value === 0)
          ? {
              text: t("start.noRevenue"),
              action: invoices ? (
                <Link href={`${base}/invoices`} className={BUTTON}>
                  {t("start.openInvoices")}
                </Link>
              ) : undefined,
            }
          : null
      }
      size="tall"
      className={className}
    >
      {bars && (
        <div className="p-4">
          <BarChart bars={bars} title={t("start.revenueByWeek")} currentLabel={t("start.thisWeek")} nameHeader={t("start.weekOf")} valueHeader={t("start.revenue")} />
        </div>
      )}
    </DashboardBlock>
  );
}
