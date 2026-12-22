import Link from "next/link";
import type { FollowUpsQuery, LateTasksQuery } from "@/generated/graphql/staff";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { t } from "@/ui/messages";
import { daysSince } from "./dashboard-followups-model";
import { leadHref, leadName, staleHref } from "./leads/lead-shared";
import { recordHref } from "./record-links";
import { NEW_TASK, TASK_PARAM, tasksHref } from "./tasks/task-paths";

// The block "Follow up" of the first screen (PILOT-F7.D18, #528): open leads without activity for FOLLOW_UP_DAYS, the
// oldest activity first, and the person's late tasks, the one due longest ago first. A row opens its lead or record.
// The server counts both lists (#562); when they hold more than the rows shown, "See all" opens each list.

export type FollowUpLeads = FollowUpsQuery["leads"];
export type LateTasks = LateTasksQuery["tasks"];

const daysText = (days: number) => (days === 1 ? t("dashboard.followUps.dayOne") : t("dashboard.followUps.days", { days }));
const lateText = (days: number) => (days === 1 ? t("dashboard.followUps.lateOne") : t("dashboard.followUps.late", { days }));

const ROW = "flex min-h-control-touch flex-wrap items-center justify-between gap-2 px-4 py-2";
const LINK = "inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline lg:min-h-control";

export interface FollowUpsProps {
  slug: string;
  /** The leads list with the filter of the block, or null when it failed. */
  leads: FollowUpLeads | null;
  /** The late tasks of the person and their count, or null without task.read or when they failed. */
  late: LateTasks | null;
  /** The time of the page, so the days read the same on server and browser. */
  now: number;
  /** The person may add tasks: each lead offers "Add task". */
  canAddTask: boolean;
  state?: DashboardBlockState;
  className?: string;
}

export function FollowUps({ slug, leads, late, now, canAddTask, state = "ready", className }: FollowUpsProps) {
  const tasks = late?.nodes ?? [];
  // The count equals the lists that "See all" opens: every lead of the filter and every late task, from the server.
  const leadCount = leads?.totalCount ?? 0;
  const taskCount = late?.totalCount ?? tasks.length;
  const count = leadCount + taskCount;
  const shown: DashboardBlockState = leads ? state : state === "loading" ? "loading" : "error";
  return (
    <DashboardBlock
      title={t("dashboard.followUps.title")}
      badge={shown === "ready" && count > 0 ? <span className="text-sm font-normal text-text-muted">{t("dashboard.followUps.count", { count })}</span> : undefined}
      state={shown}
      empty={leads && leads.nodes.length === 0 && tasks.length === 0 ? { text: t("dashboard.followUps.empty") } : null}
      size="tall"
      className={className}
    >
      {leads && (
        <ul className="flex flex-col divide-y divide-border py-1">
          {leads.nodes.map((lead) => {
            const name = leadName(lead);
            return (
              <li key={lead.id} className={ROW}>
                <Link href={leadHref(slug, lead.id)} className="flex min-h-control-touch min-w-0 flex-col justify-center hover:underline">
                  <span className="font-medium text-text">{name}</span>
                  <span className="text-sm text-text-muted">
                    {[lead.customer?.displayName, lead.stage.name, daysText(daysSince(lead.lastActivityAt, now))].filter(Boolean).join(" · ")}
                  </span>
                </Link>
                {canAddTask && (
                  <Link href={`${leadHref(slug, lead.id)}?${TASK_PARAM}=${NEW_TASK}`} className={LINK}>
                    {t("dashboard.followUps.addTask")}
                    <span className="sr-only">: {name}</span>
                  </Link>
                )}
              </li>
            );
          })}
          {leadCount > leads.nodes.length && (
            <li className={ROW}>
              <Link href={staleHref(slug)} className={LINK}>
                {t("dashboard.followUps.allLeads", { count: leadCount })}
              </Link>
            </li>
          )}
          {tasks.map((task) => (
            <li key={task.id} className={ROW}>
              <Link href={(task.subject && recordHref(slug, task.subject)) ?? tasksHref(slug)} className="flex min-h-control-touch min-w-0 flex-col justify-center hover:underline">
                <span className="font-medium text-text">{task.title}</span>
                <span className="text-sm text-text-muted">
                  {[task.subject?.label, lateText(Math.max(1, daysSince(task.dueAt!, now)))].filter(Boolean).join(" · ")}
                </span>
              </Link>
            </li>
          ))}
          {taskCount > tasks.length && (
            <li className={ROW}>
              <Link href={tasksHref(slug)} className={LINK}>
                {t("dashboard.followUps.allTasks", { count: taskCount })}
              </Link>
            </li>
          )}
        </ul>
      )}
    </DashboardBlock>
  );
}
