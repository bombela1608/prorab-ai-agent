"use client";

import { CircleCheck, RotateCcw } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { DataTable, type Column } from "@/ui/data-table";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { recordHref } from "../record-links";
import { dueText, isLate, orderTasks, type TaskRow } from "./task-model";

export interface TaskListProps {
  slug: string;
  rows: readonly TaskRow[];
  zone: string;
  /** The time of the page, so late tasks read the same on server and browser. */
  now: number;
  /** False on the page of a record, where every task is about that record. */
  showAbout?: boolean;
  /** False for a person who may not change tasks, or a read-only company. */
  canManage: boolean;
  onFinish: (task: TaskRow) => void;
  onReopen: (task: TaskRow) => void;
  /** Opens an open task to change it. */
  onEdit: (task: TaskRow) => void;
  /** False for a task that taskSave would take its record from (#225): it is not changed or opened again here. */
  mayChange?: (task: TaskRow) => boolean;
  empty: ReactNode;
  hasNextPage?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
}

const ACTION = "inline-flex min-h-control-touch lg:min-h-control min-w-control-touch lg:min-w-control items-center justify-center gap-2 rounded-control px-2 text-brand hover:bg-brand-soft";

/** Tasks with their record, due time and person. Late ones are on top and marked. See PILOT-F9. */
export function TaskList({ slug, rows, zone, now, showAbout = true, canManage, onFinish, onReopen, onEdit, mayChange = () => true, empty, hasNextPage, onLoadMore, loadingMore }: TaskListProps) {
  const columns: Column<TaskRow>[] = [
    ...(canManage
      ? [
          {
            key: "action",
            header: t("tasks.action"),
            cell: (task: TaskRow) =>
              task.doneAt ? (
                mayChange(task) && (
                  <button type="button" className={ACTION} onClick={() => onReopen(task)} aria-label={t("tasks.reopenLabel", { title: task.title })}>
                    <RotateCcw aria-hidden size={18} />
                    {t("tasks.reopen")}
                  </button>
                )
              ) : (
                <button type="button" className={ACTION} onClick={() => onFinish(task)} aria-label={t("tasks.finishLabel", { title: task.title })}>
                  <CircleCheck aria-hidden size={18} />
                  {t("tasks.finish")}
                </button>
              ),
          },
        ]
      : []),
    {
      key: "title",
      header: t("tasks.task"),
      primary: true,
      // A finished task is opened again first; then it can be changed.
      cell: (task) =>
        canManage && !task.doneAt && mayChange(task) ? (
          <button type="button" onClick={() => onEdit(task)} className="text-left font-medium text-brand hover:underline">
            {task.title}
          </button>
        ) : (
          task.title
        ),
    },
    ...(showAbout
      ? [
          {
            key: "about",
            header: t("tasks.about"),
            cell: (task: TaskRow) => {
              if (!task.subject) return "—";
              const href = recordHref(slug, task.subject);
              const kind = `notifications.kinds.${task.subject.type}`;
              // An invoice that is still a draft has no number yet: its kind names it.
              const label = task.subject.label || (hasMessage(kind) ? t(kind as MessageKey) : "—");
              return href ? (
                <Link href={href} className="text-brand underline">
                  {label}
                </Link>
              ) : (
                label
              );
            },
          },
        ]
      : []),
    {
      key: "due",
      header: t("tasks.due"),
      cell: (task) =>
        task.dueAt ? (
          <span className={isLate(task, now) ? "font-semibold text-danger" : undefined}>
            {dueText(task.dueAt, now, zone)}
            {isLate(task, now) && ` · ${t("tasks.late")}`}
          </span>
        ) : (
          "—"
        ),
    },
    { key: "for", header: t("tasks.for"), cell: (task) => task.assignee?.name ?? t("tasks.noOne") },
  ];
  return (
    <DataTable
      caption={t("tasks.title")}
      columns={columns}
      rows={orderTasks(rows, now)}
      empty={empty}
      hasNextPage={hasNextPage}
      onLoadMore={onLoadMore}
      loadingMore={loadingMore}
    />
  );
}
