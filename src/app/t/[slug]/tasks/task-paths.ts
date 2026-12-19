/** The views of /tasks: the open tasks of the person, all open tasks the person sees, and finished ones. */
export const TASK_VIEWS = ["mine", "all", "done"] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
export const VIEW_PARAM = "view";
export const isTaskView = (value: unknown): value is TaskView => TASK_VIEWS.includes(value as TaskView);

export const tasksHref = (slug: string, view: TaskView = "mine") => `/t/${encodeURIComponent(slug)}/tasks${view === "mine" ? "" : `?${VIEW_PARAM}=${view}`}`;
