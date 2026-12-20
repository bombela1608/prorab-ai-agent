"use client";

import { useCallback, useState } from "react";
import { TasksPageDocument, type TasksPageQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useConnection } from "@/ui/data/client";
import { useCan, useReadOnly, useShell } from "@/ui/data/shell";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { Tabs } from "@/ui/tabs";
import { useToast } from "@/ui/toast";
import { useTaskActions, useTaskPeople, useTaskRows } from "./task-actions";
import { TaskDrawer } from "./task-drawer";
import { TaskList } from "./task-list";
import { keepsRecord, type TaskRow } from "./task-model";
import { tasksHref, TASK_VIEWS, type TaskView } from "./task-paths";

/** The views of /tasks with their tasks; a task made or changed here shows at once. */
export function TasksView({
  slug,
  view,
  initial,
  zone,
  readsAll,
  now,
  startNew = false,
}: {
  slug: string;
  view: TaskView;
  initial: TasksPageQuery["tasks"];
  zone: string;
  readsAll: boolean;
  now: number;
  /** Opens the form of a new task at once, for "Add a task" of the first screen. */
  startNew?: boolean;
}) {
  const { memberId } = useShell();
  const readOnly = useReadOnly();
  const canManage = useCan("task.manage") && !readOnly;
  const toast = useToast();
  const variables = { assigneeId: view === "mine" ? memberId : null, done: view === "done" };
  const list = useConnection(TasksPageDocument, initial, variables, (result) => result.tasks);
  // A task that left the view by a change on this page, such as one given to someone else in Mine, leaves the list.
  const fits = useCallback((task: TaskRow) => (view === "done" ? task.doneAt !== null : task.doneAt === null && (view !== "mine" || task.assignee?.id === memberId)), [view, memberId]);
  const { rows, upsert, hide } = useTaskRows(list.nodes, fits);
  const { finish, reopen, save } = useTaskActions({ upsert, hide });
  const [editing, setEditing] = useState<TaskRow | "new" | null>(startNew && canManage ? "new" : null);
  const people = useTaskPeople(editing !== null);

  const tabs = TASK_VIEWS.map((key) => ({ key, label: t(`tasks.views.${key}`), href: tasksHref(slug, key) }));
  return (
    <>
      <PageHeader title={t("tasks.title")} actions={canManage && <Button tone="primary" onClick={() => setEditing("new")}>{t("tasks.new")}</Button>} />
      <Tabs label={t("tasks.viewsLabel")} items={tabs} value={view} />
      <TaskList
        slug={slug}
        rows={rows}
        zone={zone}
        now={now}
        canManage={canManage}
        onFinish={finish}
        onReopen={(task) => void reopen(task)}
        onEdit={setEditing}
        mayChange={(task) => keepsRecord(task, memberId, readsAll)}
        empty={<EmptyState title={t(`tasks.empty.${view}`)} />}
        hasNextPage={list.hasNextPage}
        onLoadMore={() => void list.loadMore()}
        loadingMore={list.loadingMore}
      />
      {editing && (
        <TaskDrawer
          task={editing === "new" ? null : editing}
          people={people}
          memberId={memberId}
          zone={zone}
          save={save}
          onClose={() => setEditing(null)}
          onSaved={(task, created) => {
            setEditing(null);
            upsert(task);
            toast({ tone: "success", message: t(created ? "tasks.added" : "tasks.saved", { title: task.title }) });
          }}
        />
      )}
    </>
  );
}
