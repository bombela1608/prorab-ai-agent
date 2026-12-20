import { dateInZone } from "@/platform/time/zones";
import { isLate, type TaskRow } from "./tasks/task-model";

// The block "My tasks" of the first screen (PILOT-F7, #488): the open tasks of the person.

/** Tasks the block shows. More are on /tasks, which "See all" opens. */
export const MY_TASKS_MAX = 5;

type Due = Pick<TaskRow, "dueAt" | "doneAt">;

/** True if the task is open, not late, and due today in the zone of the company. */
export function isDueToday(task: Due, now: number, zone: string): boolean {
  return task.doneAt === null && task.dueAt !== null && !isLate(task, now) && dateInZone(new Date(task.dueAt), zone) === dateInZone(new Date(now), zone);
}

/**
 * The tasks of the block: late ones first, the one due longest ago on top; then those due today, the earliest first;
 * then the rest in the order of the server. At most MY_TASKS_MAX.
 */
export function myTasks<Row extends Due>(rows: readonly Row[], now: number, zone: string): Row[] {
  const byDue = (a: Row, b: Row) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!);
  const late = rows.filter((row) => isLate(row, now)).sort(byDue);
  const today = rows.filter((row) => isDueToday(row, now, zone)).sort(byDue);
  const rest = rows.filter((row) => !isLate(row, now) && !isDueToday(row, now, zone));
  return [...late, ...today, ...rest].slice(0, MY_TASKS_MAX);
}

/** The number of late tasks among those loaded, for the badge of the block. */
export const lateCount = (rows: readonly Due[], now: number) => rows.filter((row) => isLate(row, now)).length;
