/** The views of /tasks: the open tasks of the person, all open tasks the person sees, and finished ones. */
export const TASK_VIEWS = ["mine", "all", "done"] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
export const VIEW_PARAM = "view";
/** With the value NEW_TASK, /tasks opens the form of a new task, as "Add a task" of the first screen asks (#488). */
export const TASK_PARAM = "task";
export const NEW_TASK = "new";
export const isTaskView = (value: unknown): value is TaskView => TASK_VIEWS.includes(value as TaskView);

export function tasksHref(slug: string, view: TaskView = "mine", newTask = false): string {
  const query = new URLSearchParams();
  if (view !== "mine") query.set(VIEW_PARAM, view);
  if (newTask) query.set(TASK_PARAM, NEW_TASK);
  const search = query.toString();
  return `/t/${encodeURIComponent(slug)}/tasks${search ? `?${search}` : ""}`;
}
