import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardDocument, InboxListDocument, StartDocument, TasksPageDocument, TodayDocument, type DashboardQuery } from "@/generated/graphql/staff";
import { errorReporter } from "@/platform/error-reporter";
import { runOperation } from "@/platform/pages";
import { dayInZone } from "@/platform/time/zones";
import { formatDay, formatMoney } from "@/ui/format";
import { KpiCard } from "@/ui/kpi-card";
import { firstPagePath, hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { DashboardBlock } from "@/ui/dashboard-block";
import { AttentionList } from "./attention-list";
import { DASHBOARD_GRID, SLOT } from "./dashboard-layout";
import { MyTasks } from "./my-tasks";
import { viewQuery } from "./inbox/inbox-shared";
import { WaitingConversations } from "./waiting-conversations";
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
 * Cost: one operation, then today's visits, the numbers, the person's open tasks and the waiting conversations together; `Shell` comes from the layout through ./shell-data.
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
  const report = (error: unknown) => errorReporter().report(error, { requestId: context.session.requestId, tenantId: context.session.tenantId });
  const [today, numbers, tasks, waiting] = await Promise.all([
    can("schedule.read") ? runOperation(context, TodayDocument, { period, first: TODAY_VISITS_MAX }) : null,
    // The numbers are extra: if they fail, the page still shows today's visits, and the error is reported.
    can("report.read")
      ? runOperation(context, DashboardDocument, { period: month })
          .then((answer) => answer.ownerDashboard)
          .catch((error: unknown) => {
            report(error);
            return null;
          })
      : null,
    // "My tasks" (#488): the open tasks of the person, the list that "See all" opens. If it fails, the block says so.
    can("task.read")
      ? runOperation(context, TasksPageDocument, { assigneeId: me.id, done: false })
          .then((answer) => answer.tasks.nodes)
          .catch((error: unknown) => {
            report(error);
            return null;
          })
      : undefined,
    // "Waiting for you" (#491): the Waiting view of the inbox, for those who answer customers.
    can("conversation.read") && can("conversation.reply")
      ? runOperation(context, InboxListDocument, viewQuery("waiting", me.id))
          .then((answer) => answer.conversations)
          .catch((error: unknown) => {
            report(error);
            return null;
          })
      : undefined,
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
        {tasks !== undefined && (
          // eslint-disable-next-line react-hooks/purity -- the time of this page, so late tasks read the same on server and browser
          <MyTasks initial={tasks} slug={slug} zone={zone} now={Date.now()} className={SLOT.tasks} />
        )}
        {waiting !== undefined && (
          // eslint-disable-next-line react-hooks/purity -- the time of this page, so the waits read the same on server and browser
          <WaitingConversations initial={waiting} slug={slug} now={Date.now()} className={SLOT.waiting} />
        )}
      </div>
    </>
  );
}

/** A change as a percent with its sign, such as "+12.5%". */
function percent(change: string): string {
  const value = Number(change) * 100;
  return `${value > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value)}%`;
}

/** The numbers of this month, each opening its list. A number the person may not see is null and has no card. */
function DashboardNumbers({ numbers, base, className }: { numbers: DashboardQuery["ownerDashboard"]; base: string; className: string }) {
  const money = (value: { amount: string; currency: string }) => formatMoney(value.amount, value.currency);
  return (
    <section aria-labelledby="numbers-title" className={className}>
      <h2 id="numbers-title" className="mb-2 text-sm font-medium text-text-muted">
        {t("start.numbers")}
      </h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {numbers.revenue && (
          <KpiCard
            label={t("start.revenue")}
            value={money(numbers.revenue)}
            change={numbers.revenueChange ? t("start.revenueChange", { change: percent(numbers.revenueChange) }) : undefined}
            href={`${base}/payments`}
          />
        )}
        {numbers.activeOrders !== null && numbers.activeOrders !== undefined && <KpiCard label={t("start.activeOrders")} value={numbers.activeOrders} href={`${base}/orders`} />}
        {numbers.newLeads !== null && numbers.newLeads !== undefined && <KpiCard label={t("start.newLeads")} value={numbers.newLeads} href={`${base}/leads`} />}
        {numbers.unpaid && (
          <KpiCard
            label={t("start.unpaid")}
            value={money(numbers.unpaid)}
            detail={numbers.overdue && BigInt(numbers.overdue.amount) > BigInt(0) ? t("start.overdue", { amount: money(numbers.overdue) }) : undefined}
            href={`${base}/invoices`}
          />
        )}
      </div>
    </section>
  );
}
