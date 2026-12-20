import type { TaskEmployeesQuery, TaskInput, TaskMembersQuery, TaskMeQuery, TaskRowFragment } from "@/generated/graphql/staff";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { formatDay } from "@/ui/format";
import { t } from "@/ui/messages";
import { DAY_MS } from "@/platform/time/units";

// What the task list and the task form show and send (PILOT-F9).

export type TaskRow = TaskRowFragment;

/** The time of a due date and time, as the value of an input of type datetime-local: "2026-12-19T15:00". */
const LOCAL_MOMENT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

/** True if the task is open and its due time has passed. */
export function isLate(task: Pick<TaskRow, "dueAt" | "doneAt">, now: number): boolean {
  return task.doneAt === null && task.dueAt !== null && Date.parse(task.dueAt) < now;
}

/**
 * Late tasks first, the one due longest ago on top; the others keep the order of the server, newest first. The server
 * orders by creation only, so the order holds within the loaded pages.
 */
export function orderTasks<Row extends Pick<TaskRow, "dueAt" | "doneAt">>(rows: readonly Row[], now: number): Row[] {
  const late = rows.filter((row) => isLate(row, now)).sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
  return [...late, ...rows.filter((row) => !isLate(row, now))];
}

/** The time of day in the zone, such as "15:00". */
function timeOfDay(instant: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
}

/** The due time as people read it in the zone of the company: "Today, 15:00", "Tomorrow, 09:00" or "June 14, 17:00"; a day of another year keeps it. */
export function dueText(dueAt: string, now: number, zone: string): string {
  const due = new Date(dueAt);
  const day = dateInZone(due, zone);
  const time = timeOfDay(due, zone);
  if (day === dateInZone(new Date(now), zone)) return t("tasks.dueToday", { time });
  if (day === dateInZone(new Date(now + DAY_MS), zone)) return t("tasks.dueTomorrow", { time });
  if (day === dateInZone(new Date(now - DAY_MS), zone)) return t("tasks.dueYesterday", { time });
  return t("tasks.dueOn", { day: formatDay(dueAt, zone, undefined, now), time });
}

/** The due time as the value of the form field, in the zone of the company; empty without one. */
export function dueInput(dueAt: string | null, zone: string): string {
  if (!dueAt) return "";
  const instant = new Date(dueAt);
  return `${dateInZone(instant, zone)}T${timeOfDay(instant, zone)}`;
}

/** The value of the form field as a moment, or null if it is empty or not a date and time. */
export function dueAtOf(value: string, zone: string): string | null {
  const match = LOCAL_MOMENT.exec(value.trim());
  // zonedToUtc is null for a date and time that do not exist, such as 2026-02-30 (#223).
  return match ? (zonedToUtc(match[1], match[2], zone)?.toISOString() ?? null) : null;
}

/** True if the text of the form field is empty or a date and time. */
export const isDueValue = (value: string) => value.trim() === "" || LOCAL_MOMENT.test(value.trim());

export interface Person {
  id: string;
  name: string;
}

/**
 * Whom the person may give a task to: themselves first, then the other active members. Null if the range of
 * task.manage is "own": the server then gives every task of theirs to themselves.
 */
export function peopleOf(data: TaskMeQuery & { members?: TaskMembersQuery["members"]; employees?: TaskEmployeesQuery["employees"] }): Person[] | null {
  const manage = data.me.role.permissions.find((entry) => entry.permission === "task.manage");
  if (!manage || manage.scope === "OWN") return null;
  const others = [
    ...(data.members?.nodes ?? []),
    ...(data.employees?.nodes ?? []).flatMap((employee) => (employee.membership?.status === "ACTIVE" ? [{ id: employee.membership.id, name: employee.membership.name }] : [])),
  ]
    .filter((person, index, all) => person.id !== data.me.id && all.findIndex((other) => other.id === person.id) === index)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [{ id: data.me.id, name: data.me.name }, ...others];
}

/** The input of taskSave that keeps everything of the task as it is, with the changes given. */
export function taskInput(task: Pick<TaskRow, "title" | "subject" | "assignee" | "dueAt">, changes: Partial<TaskInput> = {}): TaskInput {
  return {
    title: task.title,
    subject: task.subject ? { type: task.subject.type, id: task.subject.id } : null,
    assigneeId: task.assignee?.id ?? null,
    dueAt: task.dueAt,
    ...changes,
  };
}

/**
 * The read permissions of the records a task can have, as ATTACHMENT_SUBJECTS of src/modules/files/subjects.ts, which
 * holds server code a page must not load.
 */
const RECORD_READS = ["customer.read", "lead.read", "order.read", "schedule.read", "invoice.read"];

/** True if the person reads every record a task can have: a task they see then shows its record, if it has one. */
export function readsEveryRecord(permissions: readonly { permission: string; scope: string }[]): boolean {
  return RECORD_READS.every((read) => permissions.some((entry) => entry.permission === read && entry.scope === "ALL"));
}

/**
 * True if taskSave keeps the record of the task. The person of a task sees it also when they may not read its record;
 * its subject is then null, and taskSave would take the record away (#225). Tasks of others are seen only with their
 * record, so their subject is null only when they have none.
 */
export function keepsRecord(task: Pick<TaskRow, "subject" | "assignee">, memberId: string, readsAll: boolean): boolean {
  return task.subject !== null || task.assignee?.id !== memberId || readsAll;
}
