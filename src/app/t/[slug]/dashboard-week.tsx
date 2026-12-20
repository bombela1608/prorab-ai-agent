import Link from "next/link";
import { BarChart, type Bar } from "@/ui/charts/bar-chart";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatWeekday } from "@/ui/format";
import { t } from "@/ui/messages";

// The block "Visits this week" of the start page (PILOT-F7.D5): one bar per day from Monday, each the count of the
// visits list of that day in the range of the person, today marked; a bar opens the calendar on its day.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

export type WeekDay = { date: string; count: number };

const visits = (count: number) => (count === 1 ? t("start.visitsOne") : t("start.visitsMany", { count: String(count) }));

/** One bar per day, today marked, each opening the calendar on its day. */
export function weekBars(days: readonly WeekDay[], today: string, base: string): Bar[] {
  return days.map((day) => ({
    key: day.date,
    label: formatWeekday(day.date),
    name: formatWeekday(day.date, "long"),
    value: day.count,
    text: visits(day.count),
    current: day.date === today,
    href: `${base}/calendar?day=${day.date}`,
  }));
}

/**
 * The visits of this week in a block of the dashboard, or the next step when none is planned. `days` null means they
 * failed. "Plan a visit" shows only to a person who may plan (`canPlan`, schedule.manage).
 */
export function VisitsThisWeek({ days, today, base, canPlan, className }: { days: readonly WeekDay[] | null; today: string; base: string; canPlan: boolean; className?: string }) {
  return (
    <DashboardBlock
      title={t("start.weekVisits")}
      href={`${base}/calendar`}
      state={days ? "ready" : "error"}
      empty={
        days && days.every((day) => day.count === 0)
          ? {
              text: t("start.noVisitsWeek"),
              action: canPlan ? (
                <Link href={`${base}/calendar`} className={BUTTON}>
                  {t("start.planVisit")}
                </Link>
              ) : undefined,
            }
          : null
      }
      size="tall"
      className={className}
    >
      {days && (
        <div className="p-4">
          <BarChart bars={weekBars(days, today, base)} title={t("start.weekVisits")} currentLabel={t("start.today")} nameHeader={t("start.day")} valueHeader={t("start.visits")} />
        </div>
      )}
    </DashboardBlock>
  );
}
