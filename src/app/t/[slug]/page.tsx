import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StartDocument, TodayDocument } from "@/generated/graphql/staff";
import { runOperation } from "@/platform/pages";
import { dayInZone } from "@/platform/time/zones";
import { formatDay } from "@/ui/format";
import { firstPagePath, hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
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
 * it shows today's visits. A role with its own first page, such as Finance, goes there once that page is built.
 * Cost: one operation, two with today's visits; `Shell` comes from the layout through ./shell-data.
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
  const today = can("schedule.read") ? await runOperation(context, TodayDocument, { period, first: TODAY_VISITS_MAX }) : null;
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
    </>
  );

  return (
    <>
      <PageHeader title={title} actions={actions} />
      {today && <TodayVisits visits={today.appointments.nodes} total={today.appointments.totalCount ?? today.appointments.nodes.length} date={day.date} zone={zone} caption={title} />}
      {hasPage(slug, "/calendar", can) && (
        <p className="mt-4">
          <Link href={`${base}/calendar`} className="font-medium text-brand underline">
            {t("start.openCalendar")}
          </Link>
        </p>
      )}
    </>
  );
}
