import { describe, expect, it } from "vitest";
import { lateCount, myTasks, MY_TASKS_MAX } from "./my-tasks-model";

// PILOT-F7 (#488): the order of "My tasks" on the first screen.

const NOW = Date.parse("2026-12-19T18:00:00Z");
const ZONE = "America/New_York";
const HOUR = 3_600_000;
const task = (id: string, dueIn: number | null) => ({ id, dueAt: dueIn === null ? null : new Date(NOW + dueIn * HOUR).toISOString(), doneAt: null });

describe("My tasks", () => {
  it("shows late tasks first, then those due today, then the rest, at most five", () => {
    // 18:00 UTC is 13:00 in New York: due in 5 hours is today, in 12 hours is tomorrow.
    const rows = [task("later", 48), task("none", null), task("today-late", 5), task("late-1h", -1), task("today-soon", 1), task("late-2d", -48), task("tomorrow", 12)];
    expect(myTasks(rows, NOW, ZONE).map((row) => row.id)).toEqual(["late-2d", "late-1h", "today-soon", "today-late", "later"]);
    expect(myTasks(rows, NOW, ZONE)).toHaveLength(MY_TASKS_MAX);
  });

  it("counts the late tasks for the badge", () => {
    expect(lateCount([task("a", -1), task("b", 1), task("c", -30), task("d", null)], NOW)).toBe(2);
  });
});
