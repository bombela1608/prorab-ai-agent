import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardDocument, DayVisitsDocument, StartDocument, TodayDocument } from "@/generated/graphql/staff";
import { errorReporter } from "@/platform/error-reporter";
import { runOperation } from "@/platform/pages";
import { dayInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addDays, weekDates } from "@/ui/calendar-layout";
import { formatDay } from "@/ui/format";
import { firstPagePath, hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { DashboardBlock } from "@/ui/dashboard-block";
import { AttentionList } from "./attention-list";
import { SHOWN_STATUSES } from "./calendar/calendar-paths";
import { DASHBOARD_GRID, SLOT } from "./dashboard-layout";
import { DashboardNumbers } from "./dashboard-numbers";
import { LeadsByStage } from "./dashboard-pipeline";
import { RevenueByWeek } from "./dashboard-revenue";
import { VisitsThisWeek, type WeekDay } from "./dashboard-week";
import { shellOf, staffOf } from "./shell-data";
import { isStepKey } from "./start-paths";
import { StartSteps } from "./start-steps";
import { TODAY_VISITS_MAX } from "./today-model";
import { TodayVisits } from "./today-visits";

// The tab carries the name of the menu entry: the heading changes from the steps to today's visits, the page does not.
export const metadata: Metadata = { title: t("shell.nav.dashboard") };

const LINK_BUTTON = "inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/**
 * The start page. Owner and admin see the steps of the setup until they close the list; then, and for everyone else,
 * it shows the numbers of this month to those with report.read (PILOT-F7), and today's visits. A role with its own first
 * page, such as Finance, goes there once that page is built.
 * Cost: one operation, then today's visits, the numbers and the 7 counts of this week's visits together; `Shell` comes from the layout through ./shell-data.
 */
export default async function CompanyStart({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await staffOf(slug);
  const { me } = await shellOf(slug);
  const has = new Set(me.role.permissions.map((entry) => entry.permission));
  const can = (permission: string) => has.has(permission);
  const own = firstPagePath(me.role.key);
  if (own && hasPage(slug, own, can)) redirect(`/t/${encodeURIComponent(slug)}${own}`);

  const start = await runOperation(context, StartDocument, {});
  const closed = start.settings.some((setting) => setting.key === "onboarding.closed" && setting.value === true);
  const steps = start.onboarding.flatMap((step) => (isStepKey(step.key) ? [{ key: step.key, done: step.done, url: step.url }] : []));
  if (can("tenant.manage") && !closed) {
    return (
      <>
        <PageHeader title={t("start.title")} />
        <StartSteps steps={steps} />
      </>
    );
  }

  const zone = start.tenant.timeZone;
  const day = dayInZone(new Date(), zone);
  const title = t("start.todayTitle", { date: formatDay(day.from.toISOString(), zone) });
  const period = { from: day.from.toISOString(), to: day.to.toISOString() };
  // This month so far, in the time zone of the company (PILOT-F7). A choice of period and location comes with the lists.
  const month = { from: `${day.date.slice(0, 8)}01`, to: day.date };
  // PILOT-F7.D5: the visits of each day of this week, from Monday, each the count of that day's list, one after the
  // other to hold one connection. Extra as the numbers: a failure shows in the block, and is reported.
  const weekVisits = async (): Promise<WeekDay[]> => {
    const days: WeekDay[] = [];
    for (const date of weekDates(day.date)) {
      const range = { from: zonedToUtcOrThrow(date, "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", zone).toISOString() };
      days.push({ date, count: (await runOperation(context, DayVisitsDocument, { period: range, status: SHOWN_STATUSES })).appointments.totalCount ?? 0 });
    }
    return days;
  };
  const [today, numbers, week] = await Promise.all([
    can("schedule.read") ? runOperation(context, TodayDocument, { period, first: TODAY_VISITS_MAX }) : null,
    // The numbers are extra: if they fail, the page still shows today's visits, and the error is reported.
    can("report.read")
      ? runOperation(context, DashboardDocument, { period: month })
          .then((answer) => answer.ownerDashboard)
          .catch((error: unknown) => {
            errorReporter().report(error, { requestId: context.session.requestId, tenantId: context.session.tenantId });
            return null;
          })
      : null,
    can("schedule.read")
      ? weekVisits().catch((error: unknown) => {
          errorReporter().report(error, { requestId: context.session.requestId, tenantId: context.session.tenantId });
          return null;
        })
      : null,
  ]);
  const base = `/t/${encodeURIComponent(slug)}`;
  const actions = (
    <>
      {hasPage(slug, "/leads", can) && (
        <Link href={`${base}/leads?lead=new`} className={LINK_BUTTON}>
          {t("start.newLead")}
        </Link>
      )}
      {hasPage(slug, "/orders", can) && (
        <Link href={`${base}/orders/new`} className={LINK_BUTTON}>
          {t("start.newOrder")}
        </Link>
      )}
      {hasPage(slug, "/calendar", can) && (
        <Link href={`${base}/calendar`} className={LINK_BUTTON}>
          {t("start.openCalendar")}
        </Link>
      )}
    </>
  );

  const numbersFailed = can("report.read") && numbers === null;
  const visits = today?.appointments.nodes ?? [];
  return (
    <>
      <PageHeader title={title} actions={actions} />
      <div className={DASHBOARD_GRID}>
        {numbers && <DashboardNumbers numbers={numbers} base={base} className={SLOT.numbers} />}
        {numbersFailed && <DashboardBlock title={t("start.numbers")} state="error" className={SLOT.numbers} />}
        {can("report.read") && can("payment.read") && (
          <RevenueByWeek weeks={numbers?.weeks ?? null} base={base} allowed invoices={hasPage(slug, "/invoices", can)} className={SLOT.revenue} />
        )}
        {can("report.read") && (
          <DashboardBlock
            title={t("start.attention")}
            state={numbers ? "ready" : "error"}
            empty={numbers && numbers.attention.length === 0 ? { text: t("start.nothingWaits") } : null}
            size="tall"
            className={SLOT.attention}
          >
            {numbers && <AttentionList entries={numbers.attention} slug={slug} zone={zone} />}
          </DashboardBlock>
        )}
        {today && (
          <DashboardBlock
            title={t("start.todayBlock")}
            href={hasPage(slug, "/calendar", can) ? `${base}/calendar` : undefined}
            empty={visits.length === 0 ? { text: t("start.noVisits"), action: <p className="text-sm text-text-muted">{t("start.noVisitsHint")}</p> } : null}
            size="tall"
            className={SLOT.today}
          >
            <TodayVisits visits={visits} total={today.appointments.totalCount ?? visits.length} date={day.date} zone={zone} caption={title} />
          </DashboardBlock>
        )}
        {can("schedule.read") && <VisitsThisWeek days={week} today={day.date} base={base} canPlan={can("schedule.manage")} className={SLOT.week} />}
        {can("report.read") && can("lead.read") && <LeadsByStage pipeline={numbers ? numbers.pipeline : null} slug={slug} className={SLOT.pipeline} />}
      </div>
    </>
  );
}
