import type { Metadata } from "next";
import { ShellDocument, TasksPageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { isTaskView, NEW_TASK, TASK_PARAM, VIEW_PARAM, type TaskView } from "./task-paths";
import { readsEveryRecord } from "./task-model";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: t("tasks.title") };

/**
 * The tasks the person sees: Mine, All and Done, late ones on top.
 * Cost: two operations one after the other, `Shell` for the person and `TasksPage` for the view.
 */
export default async function TasksPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const asked = query[VIEW_PARAM];
  const view: TaskView = isTaskView(asked) ? asked : "mine";
  const context = await requireStaff(slug, "task.read");
  const shell = await runOperation(context, ShellDocument, {});
  const { tasks } = await runOperation(context, TasksPageDocument, { assigneeId: view === "mine" ? shell.me.id : null, done: view === "done" });
  return (
    <TasksView
      key={view}
      slug={slug}
      view={view}
      initial={tasks}
      zone={shell.tenant.timeZone}
      readsAll={readsEveryRecord(shell.me.role.permissions)}
      startNew={query[TASK_PARAM] === NEW_TASK}
      // eslint-disable-next-line react-hooks/purity -- the time of this page, so late tasks read the same on server and browser
      now={Date.now()}
    />
  );
}
