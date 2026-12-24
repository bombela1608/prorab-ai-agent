import Link from "next/link";
import type { AssistantActivityQuery } from "@/generated/graphql/staff";
import { BarChart, type Bar } from "@/ui/charts/bar-chart";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatWeekday } from "@/ui/format";
import { t } from "@/ui/messages";
import { inboxHref } from "./inbox/inbox-shared";

// The block "Assistant" of the start page (PILOT-F7.D20): what AI did in the last 7 days from `aiResults`, as four
// numbers (conversations, answered by AI, handed to a person, booked by AI) and a bar of conversations per day; for a
// reader with billing.read also the cost of today against the daily limit. When the assistant is off, the block says so
// and offers its settings.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-4 font-semibold text-text hover:bg-surface-muted";

/** The days that the block counts, today included. */
export const ASSISTANT_DAYS = 7;
/** The page of the assistant's settings, which the empty state opens. */
export const assistantSettingsHref = (slug: string) => `/t/${encodeURIComponent(slug)}/settings/assistant`;
/** A share of the limit is shown in whole percent. */
const PERCENT = 100;
/** The smallest cost that cents show; a cost below it reads "less than $0.01", not "$0.00". */
const CENT = 0.01;

export type AssistantActivity = AssistantActivityQuery;
type Results = AssistantActivity["aiResults"];

/** One bar per day, today marked: the conversations that started that day, the rest of the day in its text. */
export function assistantBars(days: Results["days"], today: string): Bar[] {
  return days.map((day) => ({
    key: day.date,
    label: formatWeekday(day.date),
    name: formatWeekday(day.date, "long"),
    value: day.conversations,
    text: t("dashboard.assistant.dayText", { conversations: String(day.conversations), solved: String(day.solvedAlone), handed: String(day.handedOver) }),
    current: day.date === today,
  }));
}

/** A cost in US dollars as people read it: in cents, and a cost below a cent not as "$0.00". */
export function formatCost(dollars: string): string {
  const value = Number(dollars);
  if (value > 0 && value < CENT) return t("dashboard.assistant.belowCent");
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

/** The share of the limit used today, 0 to 100, and whether the limit is reached. */
export function costShare(cost: NonNullable<Results["costToday"]>): { percent: number; reached: boolean } {
  const spent = Number(cost.spent);
  const limit = Number(cost.limit);
  if (limit <= 0) return { percent: PERCENT, reached: true };
  return { percent: Math.min(PERCENT, Math.round((spent / limit) * PERCENT)), reached: spent >= limit };
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1 rounded-control bg-surface-muted p-3">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-2xl font-bold tabular-nums text-text">{value}</dd>
    </div>
  );
}

function CostToday({ cost }: { cost: NonNullable<Results["costToday"]> }) {
  const { percent, reached } = costShare(cost);
  const text = t("dashboard.assistant.costOfLimit", { spent: formatCost(cost.spent), limit: formatCost(cost.limit) });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-text">{t("dashboard.assistant.costToday")}</span>
        <span className="tabular-nums text-text">{text}</span>
      </div>
      <div
        role="meter"
        aria-label={t("dashboard.assistant.costToday")}
        aria-valuemin={0}
        aria-valuemax={PERCENT}
        aria-valuenow={percent}
        aria-valuetext={`${text}, ${t("dashboard.assistant.costShare", { percent: String(percent) })}`}
        className="h-2 w-full overflow-hidden rounded-pill bg-surface-muted"
      >
        <div className={reached ? "h-full bg-danger" : "h-full bg-brand"} style={{ width: `${percent}%` }} />
      </div>
      <p className={reached ? "text-sm font-semibold text-danger" : "text-sm text-text-muted"}>
        {reached ? t("dashboard.assistant.limitReached") : t("dashboard.assistant.costShare", { percent: String(percent) })}
      </p>
    </div>
  );
}

/**
 * The activity of the assistant in a block of the dashboard. `activity` null means the read failed. The setup button
 * shows only to a person who may change the assistant (`canSetUp`).
 */
export function AssistantBlock({ activity, today, slug, canSetUp, className }: { activity: AssistantActivity | null; today: string; slug: string; canSetUp: boolean; className?: string }) {
  const results = activity?.aiResults ?? null;
  const on = activity?.aiAgents.some((agent) => agent.enabled) ?? false;
  const empty =
    activity && !on
      ? {
          text: t("dashboard.assistant.off"),
          action: canSetUp ? (
            <Link href={assistantSettingsHref(slug)} className={BUTTON}>
              {t("dashboard.assistant.setUp")}
            </Link>
          ) : undefined,
        }
      : results && results.conversations === 0 && !results.costToday
        ? { text: t("dashboard.assistant.noConversations") }
        : null;
  return (
    <DashboardBlock title={t("dashboard.assistant.title")} href={inboxHref(slug)} state={activity ? "ready" : "error"} empty={empty} size="tall" className={className}>
      {results && (
        <div className="flex flex-col gap-4 p-4">
          <p className="text-sm text-text-muted">{t("dashboard.assistant.last7Days")}</p>
          <dl className="grid grid-cols-2 gap-3">
            <Stat label={t("dashboard.assistant.conversations")} value={results.conversations} />
            <Stat label={t("dashboard.assistant.solvedAlone")} value={results.solvedAlone} />
            <Stat label={t("dashboard.assistant.handedOver")} value={results.handedOver} />
            <Stat label={t("dashboard.assistant.bookings")} value={results.bookings} />
          </dl>
          {results.conversations > 0 && (
            <BarChart
              bars={assistantBars(results.days, today)}
              title={t("dashboard.assistant.byDay")}
              currentLabel={t("start.today")}
              nameHeader={t("start.day")}
              valueHeader={t("dashboard.assistant.conversations")}
            />
          )}
          {results.costToday && <CostToday cost={results.costToday} />}
        </div>
      )}
    </DashboardBlock>
  );
}
