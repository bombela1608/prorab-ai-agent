import { describe, expect, it } from "vitest";
import { recordHref } from "../record-links";
import { dueAtOf, dueInput, dueText, isLate, keepsRecord, orderTasks, peopleOf, readsEveryRecord, taskInput, type TaskRow } from "./task-model";
import { tasksHref } from "./task-paths";

// PILOT-F9: what the task list shows and what the task form sends.

const NOW = Date.parse("2026-12-19T12:00:00Z");
const ZONE = "America/Los_Angeles";
const HOUR = 3_600_000;

const task = (id: string, dueInHours: number | null, done = false): TaskRow => ({
  id,
  version: 1,
  title: `Task ${id}`,
  subject: null,
  assignee: null,
  dueAt: dueInHours === null ? null : new Date(NOW + dueInHours * HOUR).toISOString(),
  doneAt: done ? new Date(NOW - HOUR).toISOString() : null,
  createdAt: new Date(NOW - HOUR).toISOString(),
});

describe("task list", () => {
  it("puts late tasks on top, the one due longest ago first, and keeps the order of the others", () => {
    const rows = [task("new", 5), task("lateHour", -1), task("noDue", null), task("lateDay", -24), task("doneLate", -48, true)];
    expect(orderTasks(rows, NOW).map((row) => row.id)).toEqual(["lateDay", "lateHour", "new", "noDue", "doneLate"]);
  });

  it("calls a finished task never late", () => {
    expect(isLate(task("a", -1), NOW)).toBe(true);
    expect(isLate(task("a", -1, true), NOW)).toBe(false);
    expect(isLate(task("a", null), NOW)).toBe(false);
  });

  it("names the day of the due time in the zone of the company", () => {
    // 12:00 UTC is 04:00 in Los Angeles on December 19.
    expect(dueText("2026-12-19T23:00:00Z", NOW, ZONE)).toBe("Today, 15:00");
    expect(dueText("2026-12-20T17:00:00Z", NOW, ZONE)).toBe("Tomorrow, 09:00");
    expect(dueText("2026-12-18T17:00:00Z", NOW, ZONE)).toBe("Yesterday, 09:00");
    expect(dueText("2027-01-04T01:30:00Z", NOW, ZONE)).toBe("January 3, 2027, 17:30");
  });

  it("links tasks to the page of their record and the views to /tasks", () => {
    expect(recordHref("alpha", { type: "SALES_ORDER", id: "o1" })).toBe("/t/alpha/orders/o1");
    expect(tasksHref("alpha")).toBe("/t/alpha/tasks");
    expect(tasksHref("alpha", "done")).toBe("/t/alpha/tasks?view=done");
  });
});

describe("task form", () => {
  it("reads and writes the due time in the zone of the company", () => {
    expect(dueInput("2026-12-19T23:00:00Z", ZONE)).toBe("2026-12-19T15:00");
    expect(dueAtOf("2026-12-19T15:00", ZONE)).toBe("2026-12-19T23:00:00.000Z");
    expect(dueAtOf("", ZONE)).toBeNull();
    expect(dueInput(null, ZONE)).toBe("");
  });

  it("offers the person first and the other active members, but no one with the range own", () => {
    const permissions = (scope: "ALL" | "OWN") => [{ permission: "task.manage", scope }];
    const data = {
      me: { id: "me", name: "Dana", role: { permissions: permissions("ALL") } },
      members: { nodes: [{ id: "b", name: "Rita" }, { id: "me", name: "Dana" }] },
      employees: { nodes: [{ id: "e", membership: { id: "a", name: "Ana", status: "ACTIVE" as const } }, { id: "f", membership: { id: "c", name: "Cid", status: "INVITED" as const } }] },
    };
    expect(peopleOf(data)?.map((person) => person.id)).toEqual(["me", "a", "b"]);
    expect(peopleOf({ ...data, me: { ...data.me, role: { permissions: permissions("OWN") } } })).toBeNull();
  });

  it("sends the record back when a task is saved again, as taskSave replaces every field", () => {
    const row = { ...task("a", 2), subject: { type: "LEAD" as const, id: "l1", label: "J. Stone" }, assignee: { id: "m", name: "Rita" } };
    expect(taskInput(row, { done: false })).toEqual({ title: "Task a", subject: { type: "LEAD", id: "l1" }, assigneeId: "m", dueAt: row.dueAt, done: false });
  });

  it("does not save again a task of the person whose record may be hidden from them (#225)", () => {
    const mine = { subject: null, assignee: { id: "me", name: "Dina" } };
    expect(keepsRecord(mine, "me", false)).toBe(false);
    expect(keepsRecord(mine, "me", true)).toBe(true);
    expect(keepsRecord({ ...mine, assignee: { id: "other", name: "Rita" } }, "me", false)).toBe(true);
    expect(keepsRecord({ ...mine, subject: { type: "LEAD", id: "l1", label: "J. Stone" } }, "me", false)).toBe(true);
    const reads = (scope: string) => ["customer.read", "lead.read", "order.read", "schedule.read", "invoice.read"].map((permission) => ({ permission, scope }));
    expect(readsEveryRecord(reads("ALL"))).toBe(true);
    expect(readsEveryRecord(reads("OWN"))).toBe(false);
    expect(readsEveryRecord(reads("ALL").slice(1))).toBe(false);
  });
});
