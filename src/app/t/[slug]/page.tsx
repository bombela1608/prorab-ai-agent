import type { Metadata } from "next";
import { numberHrefs, type NumberHrefs } from "./dashboard-links";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  AssistantActivityDocument,
  DashboardDocument,
  DashboardLocationsDocument,
  DayVisitsDocument,
  FollowUpsDocument,
  GettingStartedDocument,
  InboxListDocument,
  RecentPaymentsDocument,
  WaitingQuotesDocument,
  type WaitingQuotesQuery,
  StartDocument,
  TasksPageDocument,
  TodayDocument,
  ApprovalQuotesDocument,
  type DashboardQuery,
  type FollowUpsQuery,
  type InboxListQuery,
  type RecentPaymentsQuery,
  type TasksPageQuery,
  type TodayQuery,
} from "@/generated/graphql/staff";
import { errorReporter } from "@/platform/error-reporter";
import { runOperation } from "@/platform/pages";
import { dayInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addDays, weekDates } from "@/ui/calendar-layout";
import { formatDay } from "@/ui/format";
import { firstPagePath, hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { Skeleton } from "@/ui/skeleton";
import { DashboardBlock } from "@/ui/dashboard-block";
import { ASSISTANT_DAYS, AssistantBlock, type AssistantActivity } from "./dashboard-assistant";
import { ApprovalsBlock } from "./approvals-block";
import { APPROVALS_SHOWN, waitingQuotesOf } from "./approvals-model";
import { AttentionList } from "./attention-list";
import { locationChoice, SHOWN_STATUSES } from "./calendar/calendar-paths";
import { DashboardFilters } from "./dashboard-filters";
import { DashboardLive } from "./dashboard-live";
import { liveFeeds } from "./dashboard-live-model";
import { dashboardChoice, filtersCookie, periodDays, savedQuery } from "./dashboard-filters-model";
import { DASHBOARD_GRID, SLOT } from "./dashboard-layout";
import { FollowUps } from "./dashboard-followups";
import { FOLLOW_UP_ROWS, OPEN_LEAD_STATUSES, staleSince } from "./dashboard-followups-model";
import { DashboardNumbers } from "./dashboard-numbers";
import { GettingStarted, GettingStartedView } from "./dashboard-start";
import { showsGettingStarted, type GettingStartedCard } from "./dashboard-start-model";
import { DashboardQuotes } from "./dashboard-quotes";
import { WAITING_QUOTE_STATUSES, WAITING_QUOTES_READ } from "./dashboard-quotes-model";
import { LeadsByStage } from "./dashboard-pipeline";
import { CashThisWeek } from "./dashboard-cash";
import { ConversionFunnel } from "./dashboard-conversion";
import { CustomersBlock } from "./dashboard-customers";
import { OrdersByStatus } from "./dashboard-orders";
import { TeamToday } from "./dashboard-team";
import { inviteHref } from "./team/members/member-paths";
import { RevenueByWeek } from "./dashboard-revenue";
import { VisitsThisWeek, type WeekDay } from "./dashboard-week";
import { MyTasks } from "./my-tasks";
import { viewQuery } from "./inbox/inbox-shared";
import { WaitingConversations } from "./waiting-conversations";
import { shellOf, staffOf } from "./shell-data";
import { RecentActivity } from "./recent-activity";
import { RecentPayments } from "./recent-payments";
import { RECENT_PAYMENT_STATUSES, RECENT_PAYMENTS_MAX, recentPaymentsPeriod } from "./recent-payments-model";
import { isStepKey } from "./start-paths";
import { StartSteps } from "./start-steps";
import { TODAY_VISITS_MAX } from "./today-model";
import { TodayVisits } from "./today-visits";
import { UnpaidInvoices } from "./unpaid-invoices";

// The tab carries the name of the menu entry: the heading changes from the steps to today's visits, the page does not.
export const metadata: Metadata = { title: t("shell.nav.dashboard") };

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-3 text-sm font-semibold text-text hover:border-brand hover:bg-brand-soft hover:text-brand sm:px-4";

/**
 * The start page. Owner and admin see the steps of the setup until they close the list; then, and for everyone else,
 * it shows the numbers of this month to those with report.read (PILOT-F7), and today's visits. A role with its own first
 * page, such as Finance, goes there once that page is built.
 * Cost: one operation, with the card Getting started for owner and admin, for those with report.read the locations of the choice of period and location (D25), then today's visits, the numbers, the person's open tasks, the waiting conversations,
 * recent payments, the quotes to approve and the leads to follow up together, each block streamed as its list arrives; `Shell` comes from the layout through ./shell-data.
 */
export default async function CompanyStart({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const context = await staffOf(slug);
  const { me } = await shellOf(slug);
  const has = new Set(me.role.permissions.map((entry) => entry.permission));
  const can = (permission: string) => has.has(permission);
  const own = firstPagePath(me.role.key);
  if (own && hasPage(slug, own, can)) redirect(`/t/${encodeURIComponent(slug)}${own}`);

  // The card Getting started (PILOT-F7.D19) is read with the start, so the page does not jump when it is hidden.
  const [start, gettingStarted] = await Promise.all([
    runOperation(context, StartDocument, {}),
    can("tenant.manage")
      ? runOperation(context, GettingStartedDocument, {})
          .then((answer): GettingStartedCard | null => answer.gettingStarted)
          .catch((error: unknown) => {
            errorReporter().report(error, { requestId: context.session.requestId, tenantId: context.session.tenantId });
            return null;
          })
      : undefined,
  ]);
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
  // The period and location (PILOT-F7.D25), for those with report.read: from the address, else the member's cookie,
  // else this month so far and all locations. Only the locations of the person are offered; the server refuses others.
  const cookie = filtersCookie(me.id);
  const offered = can("report.read") && can("location.read") ? await runOperation(context, DashboardLocationsDocument, {}) : null;
  const { shown: locations } = locationChoice(
    (offered?.locations.nodes ?? []).filter((location) => !location.archivedAt),
    null,
    (offered?.me.locations ?? []).map((entry) => entry.id),
  );
  const choice = can("report.read")
    ? dashboardChoice(await searchParams, savedQuery((await cookies()).get(cookie)?.value), locations)
    : dashboardChoice({}, {}, []);
  const days = periodDays(choice.period, day.date);
  const locationId = choice.locationId ?? undefined;
  const report = (error: unknown) => errorReporter().report(error, { requestId: context.session.requestId, tenantId: context.session.tenantId });
  // Each block loads on its own and shows its skeleton until then, so the page does not wait for the slowest list and
  // does not jump. A block whose list fails says so; the error is reported.
  const failed = (error: unknown) => {
    report(error);
    return null;
  };
  const today = can("schedule.read") ? runOperation(context, TodayDocument, { period, first: TODAY_VISITS_MAX, locationId }) : null;
  const numbers = can("report.read")
    ? runOperation(context, DashboardDocument, { period: days, locationId })
        .then((answer) => answer.ownerDashboard)
        .catch(failed)
    : null;
  // "My tasks" (#488): the open tasks of the person, the list that "See all" opens.
  const tasks = can("task.read")
    ? runOperation(context, TasksPageDocument, { assigneeId: me.id, done: false })
        .then((answer) => answer.tasks.nodes)
        .catch(failed)
    : null;
  // Recent payments come from the payments list (PILOT-F7.D9).
  const now = new Date().getTime();
  // "Follow up" (PILOT-F7.D18): the leads list with no change for some days; the late tasks come from "My tasks".
  const followUps = can("lead.read")
    ? runOperation(context, FollowUpsDocument, { staleSince: staleSince(now), status: OPEN_LEAD_STATUSES, first: FOLLOW_UP_ROWS })
        .then((answer) => answer.leads)
        .catch(failed)
    : null;
  const payments =
    can("report.read") && can("payment.read")
      ? runOperation(context, RecentPaymentsDocument, { status: [...RECENT_PAYMENT_STATUSES], period: recentPaymentsPeriod(now), first: RECENT_PAYMENTS_MAX, locationId })
          .then((answer) => answer.payments.nodes)
          .catch(failed)
      : null;
  // "Quotes with customers" (PILOT-F7.D15): the sent quotes of the quotes list, in the range of the person.
  const quotes = can("quote.read")
    ? runOperation(context, WaitingQuotesDocument, { status: [...WAITING_QUOTE_STATUSES], first: WAITING_QUOTES_READ })
        .then((answer) => answer.quotes)
        .catch(failed)
    : null;
  // PILOT-F7.D5: the visits of each day of this week, from Monday, each the count of that day's list with the statuses
  // that the calendar shows, one after the other to hold one connection.
  const weekVisits = async (): Promise<WeekDay[]> => {
    const days: WeekDay[] = [];
    for (const date of weekDates(day.date)) {
      const range = { from: zonedToUtcOrThrow(date, "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", zone).toISOString() };
      days.push({ date, count: (await runOperation(context, DayVisitsDocument, { period: range, status: SHOWN_STATUSES, locationId })).appointments.totalCount ?? 0 });
    }
    return days;
  };
  const week = can("schedule.read") ? weekVisits().catch(failed) : null;
  // "To approve" (#495): the list's view To approve, one more than shown, so the person's own quote can be left out.
  const approvals = can("quote.approve")
    ? runOperation(context, ApprovalQuotesDocument, { first: APPROVALS_SHOWN + 1 })
        .then((answer) => waitingQuotesOf(answer.quotes, me.id))
        .catch(failed)
    : null;
  // "Waiting for you" (#491): the Waiting view of the inbox, for those who answer customers.
  const waiting =
    can("conversation.read") && can("conversation.reply")
      ? runOperation(context, InboxListDocument, viewQuery("waiting", me.id))
          .then((answer) => answer.conversations)
          .catch(failed)
      : null;
  // "Assistant" (PILOT-F7.D20): what AI did in the last 7 days, today included, for those who may read conversations
  // and AI; the cost only for those with billing.read.
  const assistant =
    can("ai.read") && can("conversation.read")
      ? runOperation(context, AssistantActivityDocument, {
          period: { from: zonedToUtcOrThrow(addDays(day.date, 1 - ASSISTANT_DAYS), "00:00", zone).toISOString(), to: day.to.toISOString() },
        }).catch(failed)
      : null;
  const base = `/t/${encodeURIComponent(slug)}`;
  // PILOT-F7.D26: the time the blocks were loaded, and the live updates of Waiting, Today, My tasks and Needs attention.
  const actions = (
    <>
      <DashboardLive updatedAt={new Date(now).toISOString()} zone={zone} feeds={liveFeeds(can)} locationId={choice.locationId} />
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

  const periodTitle = t(`dashboard.filters.periods.${choice.period}`);
  const loading = (title: string, className: string) => <DashboardBlock title={title} state="loading" size="tall" className={className} />;
  return (
    <>
      <PageHeader title={title} actions={actions} />
      <div className={DASHBOARD_GRID}>
        {gettingStarted === null && <GettingStartedView card={null} className={SLOT.gettingStarted} />}
        {gettingStarted && showsGettingStarted(gettingStarted) && <GettingStarted card={gettingStarted} className={SLOT.gettingStarted} />}
        {numbers && <DashboardFilters base={base} cookie={cookie} period={choice.period} locationId={choice.locationId} locations={locations} className={SLOT.filters} />}
        {numbers && (
          <Suspense fallback={<NumbersSkeleton title={periodTitle} className={SLOT.numbers} />}>
            <NumbersBlock numbers={numbers} hrefs={numberHrefs(slug, days, choice.locationId)} title={periodTitle} oneLocation={choice.locationId !== null} />
          </Suspense>
        )}
        {numbers && (
          <Suspense fallback={loading(t("start.attention"), SLOT.attention)}>
            <AttentionBlock numbers={numbers} slug={slug} zone={zone} />
          </Suspense>
        )}
        {numbers && can("payment.read") && (
          <Suspense fallback={loading(t("start.revenueByWeek"), SLOT.revenue)}>
            <RevenueBlock numbers={numbers} base={base} invoices={hasPage(slug, "/invoices", can)} />
          </Suspense>
        )}
        {approvals && (
          <Suspense fallback={null}>
            <ApprovalsLoaded approvals={approvals} slug={slug} />
          </Suspense>
        )}
        {today && (
          <Suspense fallback={loading(t("start.todayBlock"), SLOT.today)}>
            <TodayBlock today={today} href={hasPage(slug, "/calendar", can) ? `${base}/calendar` : undefined} date={day.date} zone={zone} caption={title} slug={slug} plan={hasPage(slug, "/calendar", can) && can("schedule.manage") ? `${base}/calendar` : null} />
          </Suspense>
        )}
        {week && (
          <Suspense fallback={loading(t("start.weekVisits"), SLOT.week)}>
            <WeekBlock week={week} today={day.date} base={base} canPlan={can("schedule.manage")} />
          </Suspense>
        )}
        {numbers && can("lead.read") && (
          <Suspense fallback={loading(t("start.leadsByStage"), SLOT.pipeline)}>
            <PipelineBlock numbers={numbers} slug={slug} />
          </Suspense>
        )}
        {tasks && (
          <Suspense fallback={loading(t("dashboard.myTasks"), SLOT.tasks)}>
            <TasksBlock tasks={tasks} slug={slug} zone={zone} />
          </Suspense>
        )}
        {followUps && (
          <Suspense fallback={loading(t("dashboard.followUps.title"), SLOT.followUps)}>
            <FollowUpsBlock leads={followUps} tasks={tasks} slug={slug} now={now} canAddTask={can("task.manage")} />
          </Suspense>
        )}
        {waiting && (
          <Suspense fallback={loading(t("dashboard.waiting"), SLOT.waiting)}>
            <WaitingBlock waiting={waiting} slug={slug} />
          </Suspense>
        )}
        {numbers && can("order.read") && (
          <Suspense fallback={loading(t("start.ordersByStatus"), SLOT.orders)}>
            <OrdersBlock numbers={numbers} slug={slug} locationId={choice.locationId} />
          </Suspense>
        )}
        {numbers && can("employee.read") && can("schedule.read") && (
          <Suspense fallback={loading(t("dashboard.team.title"), SLOT.team)}>
            <TeamBlock
              numbers={numbers}
              slug={slug}
              listHref={hasPage(slug, "/team/employees", can) ? `${base}/team/employees` : undefined}
              inviteHref={hasPage(slug, "/team/members", can) && can("member.manage") ? inviteHref(slug) : null}
            />
          </Suspense>
        )}
        {numbers && can("customer.read") && (
          <Suspense fallback={loading(t("dashboard.customers.title"), SLOT.customers)}>
            <CustomersLoaded numbers={numbers} slug={slug} canImport={hasPage(slug, "/customers", can) && can("customer.manage")} />
          </Suspense>
        )}
        {numbers && can("invoice.read") && (
          <Suspense fallback={loading(t("start.unpaidTitle"), SLOT.unpaid)}>
            <UnpaidBlock numbers={numbers} slug={slug} zone={zone} now={now} canCreate={hasPage(slug, "/invoices", can) && can("invoice.manage")} />
          </Suspense>
        )}
        {numbers && can("lead.read") && (
          <Suspense fallback={loading(t("start.last30Days"), SLOT.conversion)}>
            <ConversionBlock numbers={numbers} slug={slug} />
          </Suspense>
        )}
        {numbers && can("invoice.read") && (
          <Suspense fallback={loading(t("start.cashWeek"), SLOT.cashWeek)}>
            <CashBlock numbers={numbers} slug={slug} locationId={choice.locationId} today={day.date} canCreate={hasPage(slug, "/invoices", can) && can("invoice.manage")} />
          </Suspense>
        )}
        {payments && (
          <Suspense fallback={loading(t("start.paymentsTitle"), SLOT.payments)}>
            <PaymentsBlock
              payments={payments}
              slug={slug}
              zone={zone}
              now={now}
              canRecord={hasPage(slug, "/invoices", can) && can("payment.collect")}
              pages={{ invoices: hasPage(slug, "/invoices", can), orders: hasPage(slug, "/orders", can), customers: hasPage(slug, "/customers", can) }}
            />
          </Suspense>
        )}
        {numbers && can("history.read") && (
          <Suspense fallback={loading(t("start.activityTitle"), SLOT.activity)}>
            <ActivityBlock
              numbers={numbers}
              slug={slug}
              zone={zone}
              now={now}
              pages={{ LEAD: hasPage(slug, "/leads", can), SALES_ORDER: hasPage(slug, "/orders", can), INVOICE: hasPage(slug, "/invoices", can) }}
              newLead={hasPage(slug, "/leads", can) ? `${base}/leads?lead=new` : null}
              newOrder={hasPage(slug, "/orders", can) ? `${base}/orders/new` : null}
            />
          </Suspense>
        )}
        {assistant && (
          <Suspense fallback={loading(t("dashboard.assistant.title"), SLOT.aiActivity)}>
            <AssistantLoaded activity={assistant} today={day.date} slug={slug} canSetUp={hasPage(slug, "/settings/assistant", can) && can("ai.manage")} />
          </Suspense>
        )}
        {quotes && (
          <Suspense fallback={loading(t("start.quotesTitle"), SLOT.quotes)}>
            <QuotesBlock
              quotes={quotes}
              slug={slug}
              zone={zone}
              now={now}
              canOpen={hasPage(slug, "/quotes", can)}
              newQuote={hasPage(slug, "/quotes", can) && hasPage(slug, "/customers", can) && can("quote.manage") ? `${base}/customers` : null}
            />
          </Suspense>
        )}
      </div>
    </>
  );
}

type Numbers = Promise<DashboardQuery["ownerDashboard"] | null>;

/** The four numbers, or the error of the block in their place. */
async function NumbersBlock({ numbers, title, ...rest }: { numbers: Numbers; hrefs: NumberHrefs; title: string; oneLocation: boolean }) {
  const loaded = await numbers;
  return loaded ? <DashboardNumbers numbers={loaded} title={title} className={SLOT.numbers} {...rest} /> : <DashboardBlock title={title} state="error" className={SLOT.numbers} />;
}

/** The place of the four numbers while they load: four cards of the same height. */
function NumbersSkeleton({ title, className }: { title: string; className: string }) {
  return (
    <section aria-labelledby="numbers-title" aria-busy className={className}>
      <h2 id="numbers-title" className="mb-2 text-sm font-medium text-text-muted">
        {title}
      </h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: KPI_CARDS }, (_, index) => (
          <Skeleton key={index} variant="block" className="min-h-24 rounded-card border border-border bg-surface p-4" />
        ))}
      </div>
    </section>
  );
}

/** Cards of the numbers: revenue, active orders, new leads and unpaid invoices. */
const KPI_CARDS = 4;

async function AttentionBlock({ numbers, slug, zone }: { numbers: Numbers; slug: string; zone: string }) {
  const loaded = await numbers;
  return (
    <DashboardBlock
      title={t("start.attention")}
      state={loaded ? "ready" : "error"}
      empty={loaded && loaded.attention.length === 0 ? { text: t("start.nothingWaits") } : null}
      size="tall"
      className={SLOT.attention}
    >
      {loaded && <AttentionList entries={loaded.attention} slug={slug} zone={zone} />}
    </DashboardBlock>
  );
}

async function TodayBlock({
  today,
  href,
  date,
  zone,
  caption,
  slug,
  plan,
}: {
  today: Promise<TodayQuery>;
  href: string | undefined;
  date: string;
  zone: string;
  caption: string;
  slug: string;
  /** The calendar, for a person who may plan visits (PILOT-F7.D14: "Plan a visit" in the empty state). */
  plan: string | null;
}) {
  const { appointments } = await today;
  const visits = appointments.nodes;
  return (
    <DashboardBlock
      title={t("start.todayBlock")}
      href={href}
      empty={
        visits.length === 0
          ? {
              text: t("start.noVisits"),
              action: plan ? (
                <Link href={plan} className={LINK_BUTTON}>
                  {t("start.planVisit")}
                </Link>
              ) : (
                <p className="text-sm text-text-muted">{t("start.noVisitsHint")}</p>
              ),
            }
          : null
      }
      size="tall"
      className={SLOT.today}
    >
      <TodayVisits visits={visits} total={appointments.totalCount ?? visits.length} date={date} zone={zone} caption={caption} slug={slug} />
    </DashboardBlock>
  );
}

/** "To approve" once its quotes are in. While they load it shows nothing, since it may stay hidden. */
async function ApprovalsLoaded({ approvals, slug }: { approvals: Promise<ReturnType<typeof waitingQuotesOf> | null>; slug: string }) {
  const loaded = await approvals;
  return <ApprovalsBlock quotes={loaded?.quotes ?? []} total={loaded?.total ?? 0} slug={slug} allowed state={loaded ? "ready" : "error"} className={SLOT.approvals} />;
}

async function TasksBlock({ tasks, slug, zone }: { tasks: Promise<TasksPageQuery["tasks"]["nodes"] | null>; slug: string; zone: string }) {
  const initial = await tasks;
  // eslint-disable-next-line react-hooks/purity -- the time of this page, so late tasks read the same on server and browser
  return <MyTasks initial={initial} slug={slug} zone={zone} now={Date.now()} className={SLOT.tasks} />;
}

async function FollowUpsBlock({
  leads,
  tasks,
  ...rest
}: {
  leads: Promise<FollowUpsQuery["leads"] | null>;
  tasks: Promise<TasksPageQuery["tasks"]["nodes"] | null> | null;
  slug: string;
  now: number;
  canAddTask: boolean;
}) {
  const [loaded, open] = await Promise.all([leads, tasks]);
  return <FollowUps leads={loaded} tasks={open ?? null} className={SLOT.followUps} {...rest} />;
}

async function WaitingBlock({ waiting, slug }: { waiting: Promise<InboxListQuery["conversations"] | null>; slug: string }) {
  const initial = await waiting;
  // eslint-disable-next-line react-hooks/purity -- the time of this page, so the waits read the same on server and browser
  return <WaitingConversations initial={initial} slug={slug} now={Date.now()} className={SLOT.waiting} />;
}

async function RevenueBlock({ numbers, base, invoices }: { numbers: Numbers; base: string; invoices: boolean }) {
  const loaded = await numbers;
  return <RevenueByWeek weeks={loaded?.weeks ?? null} base={base} allowed invoices={invoices} className={SLOT.revenue} />;
}

async function WeekBlock({ week, today, base, canPlan }: { week: Promise<WeekDay[] | null>; today: string; base: string; canPlan: boolean }) {
  return <VisitsThisWeek days={await week} today={today} base={base} canPlan={canPlan} className={SLOT.week} />;
}

async function AssistantLoaded({ activity, ...rest }: { activity: Promise<AssistantActivity | null>; today: string; slug: string; canSetUp: boolean }) {
  return <AssistantBlock activity={await activity} className={SLOT.aiActivity} {...rest} />;
}

async function PipelineBlock({ numbers, slug }: { numbers: Numbers; slug: string }) {
  const loaded = await numbers;
  return <LeadsByStage pipeline={loaded ? loaded.pipeline : null} slug={slug} className={SLOT.pipeline} />;
}

async function ConversionBlock({ numbers, slug }: { numbers: Numbers; slug: string }) {
  const loaded = await numbers;
  return <ConversionFunnel conversion={loaded ? loaded.conversion : null} slug={slug} className={SLOT.conversion} />;
}

async function CashBlock({ numbers, ...rest }: { numbers: Numbers; slug: string; locationId: string | null; today: string; canCreate: boolean }) {
  const loaded = await numbers;
  return <CashThisWeek days={loaded?.cashWeek ?? null} overdue={loaded?.overdue ?? null} className={SLOT.cashWeek} {...rest} />;
}

async function OrdersBlock({ numbers, slug, locationId }: { numbers: Numbers; slug: string; locationId: string | null }) {
  const loaded = await numbers;
  return <OrdersByStatus bars={loaded ? loaded.orderStatuses : null} slug={slug} locationId={locationId} className={SLOT.orders} />;
}

async function TeamBlock({ numbers, ...rest }: { numbers: Numbers; slug: string; listHref?: string; inviteHref: string | null }) {
  const loaded = await numbers;
  return <TeamToday rows={loaded ? loaded.teamToday : null} className={SLOT.team} {...rest} />;
}

async function CustomersLoaded({ numbers, ...rest }: { numbers: Numbers; slug: string; canImport: boolean }) {
  const loaded = await numbers;
  return <CustomersBlock newCustomers={loaded?.newCustomers ?? null} topCustomers={loaded?.topCustomers ?? null} failed={!loaded} className={SLOT.customers} {...rest} />;
}

async function UnpaidBlock({ numbers, ...rest }: { numbers: Numbers; slug: string; zone: string; now: number; canCreate: boolean }) {
  const loaded = await numbers;
  return <UnpaidInvoices invoices={loaded?.topUnpaid ?? []} state={loaded ? "ready" : "error"} className={SLOT.unpaid} {...rest} />;
}

async function PaymentsBlock({
  payments,
  ...rest
}: {
  payments: Promise<RecentPaymentsQuery["payments"]["nodes"] | null>;
  slug: string;
  zone: string;
  now: number;
  canRecord: boolean;
  pages: { invoices: boolean; orders: boolean; customers: boolean };
}) {
  const loaded = await payments;
  return <RecentPayments payments={loaded ?? []} state={loaded ? "ready" : "error"} className={SLOT.payments} {...rest} />;
}

async function ActivityBlock({
  numbers,
  ...rest
}: {
  numbers: Numbers;
  slug: string;
  zone: string;
  now: number;
  pages: { LEAD: boolean; SALES_ORDER: boolean; INVOICE: boolean };
  newLead: string | null;
  newOrder: string | null;
}) {
  const loaded = await numbers;
  return <RecentActivity entries={loaded?.recentActivity ?? []} state={loaded ? "ready" : "error"} className={SLOT.activity} {...rest} />;
}

async function QuotesBlock({
  quotes,
  ...rest
}: {
  quotes: Promise<WaitingQuotesQuery["quotes"] | null>;
  slug: string;
  zone: string;
  now: number;
  canOpen: boolean;
  newQuote: string | null;
}) {
  const loaded = await quotes;
  return <DashboardQuotes quotes={loaded?.nodes ?? []} total={loaded?.totalCount ?? 0} state={loaded ? "ready" : "error"} className={SLOT.quotes} {...rest} />;
}
