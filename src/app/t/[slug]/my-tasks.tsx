"use client";

import Link from "next/link";
import { useCan, useReadOnly } from "@/ui/data/shell";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { recordHref } from "./record-links";
import { lateCount, myTasks } from "./my-tasks-model";
import { useTaskActions, useTaskRows } from "./tasks/task-actions";
import { dueText, isLate, type TaskRow } from "./tasks/task-model";
import { tasksHref } from "./tasks/task-paths";

// The block "My tasks" of the first screen (PILOT-F7, #488): the open tasks of the person, late ones first.

export interface MyTasksListProps {
  slug: string;
  /** The open tasks of the person as loaded; the block orders them and shows at most five. */
  rows: readonly TaskRow[];
  state?: DashboardBlockState;
  zone: string;
  /** The time of the page, so late tasks read the same on server and browser. */
  now: number;
  /** False for a person who may not change tasks, or a read-only company: then there is no checkbox. */
  canManage: boolean;
  onFinish: (task: TaskRow) => void;
  className?: string;
}

/** The block with its tasks. A checkbox finishes a task; the page offers Undo for 5 seconds, as /tasks does. */
export function MyTasksList({ slug, rows, state = "ready", zone, now, canManage, onFinish, className }: MyTasksListProps) {
  const shown = myTasks(rows, now, zone);
  const late = lateCount(rows, now);
  const add = canManage ? (
    <Link href={tasksHref(slug, "mine", true)} className="inline-flex min-h-control-touch items-center font-medium text-brand underline lg:min-h-control">
      {t("dashboard.addTask")}
    </Link>
  ) : undefined;
  return (
    <DashboardBlock
      title={t("dashboard.myTasks")}
      href={tasksHref(slug)}
      badge={
        state === "ready" && late > 0 ? (
          <span className="rounded-full border border-danger bg-danger-soft px-2 py-0.5 text-sm font-medium text-danger">{t("dashboard.lateCount", { count: late })}</span>
        ) : undefined
      }
      state={state}
      empty={shown.length === 0 ? { text: t("tasks.empty.mine"), action: add } : null}
      size="tall"
      className={className}
    >
      <ul className="divide-y divide-border">
        {shown.map((task) => (
          <li key={task.id} className="flex items-start gap-1 px-2 py-1">
            {canManage && (
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-control hover:bg-surface-muted">
                <input type="checkbox" className="size-5 accent-brand" aria-label={t("tasks.finishLabel", { title: task.title })} onChange={() => onFinish(task)} />
              </label>
            )}
            <div className={canManage ? "flex flex-col gap-0.5 py-2" : "flex flex-col gap-0.5 px-2 py-2"}>
              <span className="font-medium text-text">{task.title}</span>
              {/* A line of text: its record link is a link within it, as on /tasks. */}
              <p className="text-sm text-text-muted">
                <About slug={slug} subject={task.subject} />
                {task.dueAt && (
                  <span className={isLate(task, now) ? "font-semibold text-danger" : undefined}>
                    {task.subject ? " · " : ""}
                    {isLate(task, now) && `${t("dashboard.late")} · `}
                    {dueText(task.dueAt, now, zone)}
                  </span>
                )}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </DashboardBlock>
  );
}

/** The record of a task as a link, as on /tasks. */
function About({ slug, subject }: { slug: string; subject: TaskRow["subject"] }) {
  if (!subject) return null;
  const href = recordHref(slug, subject);
  const kind = `notifications.kinds.${subject.type}`;
  // An invoice that is still a draft has no number yet: its kind names it.
  const label = subject.label || (hasMessage(kind) ? t(kind as MessageKey) : "—");
  return href ? (
    <Link href={href} className="text-brand underline">
      {label}
    </Link>
  ) : (
    <span>{label}</span>
  );
}

const isOpen = (task: TaskRow) => task.doneAt === null;
const NO_TASKS: readonly TaskRow[] = [];

/** "My tasks" with finishing: a finished task leaves the block at once and is sent when its undo time is over. */
export function MyTasks({ initial, ...props }: Omit<MyTasksListProps, "rows" | "state" | "onFinish" | "canManage"> & { initial: readonly TaskRow[] | null }) {
  const readOnly = useReadOnly();
  const canManage = useCan("task.manage") && !readOnly;
  const { rows, upsert, hide } = useTaskRows(initial ?? NO_TASKS, isOpen);
  const { finish } = useTaskActions({ upsert, hide });
  return <MyTasksList {...props} rows={rows} state={initial ? "ready" : "error"} canManage={canManage} onFinish={finish} />;
}
