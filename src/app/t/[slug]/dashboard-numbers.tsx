import type { DashboardQuery } from "@/generated/graphql/staff";
import type { NumberHrefs } from "./dashboard-links";
import { Sparkline } from "@/ui/charts/sparkline";
import { formatCalendarDate, formatMoney } from "@/ui/format";
import { Banknote, ClipboardList, FileText, Target } from "lucide-react";
import { KpiCard, type TrendDirection } from "@/ui/kpi-card";
import { t } from "@/ui/messages";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

// The numbers of the start page (PILOT-F7.D2): four cards, each opening its list, with the trend and a sparkline of the
// last 8 weeks for the flows, revenue and new leads. Active orders and Unpaid are states, so they have no line.

export type DashboardNumbersData = DashboardQuery["ownerDashboard"];

/** The direction and the words of a change, such as "Up 12.5% against the days before" for "0.1250". */
export function trendOf(change: string | null | undefined): { direction: TrendDirection; text: string } | undefined {
  if (change === null || change === undefined) return undefined;
  const value = Number(change);
  if (value === 0) return { direction: "same", text: t("start.trendSame") };
  const amount = `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(Math.abs(value) * 100)}%`;
  return value > 0 ? { direction: "up", text: t("start.trendUp", { change: amount }) } : { direction: "down", text: t("start.trendDown", { change: amount }) };
}

/** The values of a line, or nothing when every week is 0 or unknown: an empty line says nothing. */
function lineOf(values: (number | null)[]): number[] | null {
  if (values.some((value) => value === null) || values.every((value) => value === 0)) return null;
  return values as number[];
}

const HEADING = "mb-2 text-sm font-medium text-text-muted";
const GRID = "grid grid-cols-2 gap-3 lg:grid-cols-4";
/** The icons of the numbers are those of their pages in the menu, at the size of the tile of KpiCard. */
const ICON_SIZE = 18;

/**
 * The numbers of the chosen period (D25; this month without a choice), each opening its list. A number the person may not
 * see is null and has no card. New leads open the leads created in the period; with one location chosen they say that
 * they are of all locations, because a lead has no location.
 */
export function DashboardNumbers({
  numbers,
  hrefs,
  title = t("start.numbers"),
  oneLocation = false,
  className,
}: {
  numbers: DashboardNumbersData;
  /** The list of each number, with the period and location of the dashboard (numberHrefs). */
  hrefs: NumberHrefs;
  title?: string;
  oneLocation?: boolean;
  className?: string;
}) {
  const money = (value: { amount: string; currency: string }) => formatMoney(value.amount, value.currency);
  const weeks = numbers.weeks;
  const revenueLine = lineOf(weeks.map((week) => (week.revenue ? Number(week.revenue.amount) : null)));
  const leadsLine = lineOf(weeks.map((week) => week.newLeads ?? null));
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  return (
    <section aria-labelledby="numbers-title" data-tour={TOUR_TARGET.dashboardNumbers} className={className}>
      <h2 id="numbers-title" className={HEADING}>
        {title}
      </h2>
      <div className={GRID}>
        {numbers.revenue && (
          <KpiCard
            label={t("start.revenue")}
            value={money(numbers.revenue)}
            icon={<Banknote size={ICON_SIZE} />}
            trend={trendOf(numbers.revenueChange)}
            chart={revenueLine && first.revenue && last.revenue && <Sparkline values={revenueLine} label={t("start.revenueLine", { first: money(first.revenue), last: money(last.revenue) })} />}
            href={hrefs.revenue}
          />
        )}
        {numbers.activeOrders !== null && numbers.activeOrders !== undefined && <KpiCard label={t("start.activeOrders")} value={numbers.activeOrders} icon={<ClipboardList size={ICON_SIZE} />} href={hrefs.activeOrders} />}
        {numbers.newLeads !== null && numbers.newLeads !== undefined && (
          <KpiCard
            label={t("start.newLeads")}
            value={numbers.newLeads}
            icon={<Target size={ICON_SIZE} />}
            trend={trendOf(numbers.newLeadsChange)}
            chart={leadsLine && <Sparkline values={leadsLine} label={t("start.leadsLine", { first: String(leadsLine[0]), last: String(leadsLine[leadsLine.length - 1]) })} />}
            detail={oneLocation ? t("start.newLeadsAllLocations") : undefined}
            href={hrefs.newLeads}
          />
        )}
        {numbers.unpaid && (
          <KpiCard
            label={t("start.unpaid")}
            value={money(numbers.unpaid)}
            icon={<FileText size={ICON_SIZE} />}
            detail={numbers.overdue && BigInt(numbers.overdue.amount) > BigInt(0) ? t("start.overdue", { amount: money(numbers.overdue) }) : undefined}
            href={hrefs.unpaid}
          />
        )}
      </div>
      {(revenueLine || leadsLine) && <WeeksTable weeks={weeks} />}
    </section>
  );
}

/** The numbers of the sparklines as a table, for those who do not see the lines and for the exact values. */
function WeeksTable({ weeks }: { weeks: DashboardNumbersData["weeks"] }) {
  const revenue = weeks.some((week) => week.revenue);
  const leads = weeks.some((week) => week.newLeads !== null && week.newLeads !== undefined);
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium text-brand underline">{t("start.weeksShow")}</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">{t("start.weeksCaption")}</caption>
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th scope="col" className="py-1 pr-4 font-medium">
                {t("start.weekOf")}
              </th>
              {revenue && (
                <th scope="col" className="py-1 pr-4 text-right font-medium">
                  {t("start.revenue")}
                </th>
              )}
              {leads && (
                <th scope="col" className="py-1 text-right font-medium">
                  {t("start.newLeads")}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.start} className="border-b border-border last:border-0">
                <th scope="row" className="py-1 pr-4 font-normal">
                  {formatCalendarDate(week.start)}
                </th>
                {revenue && <td className="py-1 pr-4 text-right">{week.revenue ? formatMoney(week.revenue.amount, week.revenue.currency) : ""}</td>}
                {leads && <td className="py-1 text-right">{week.newLeads ?? ""}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
