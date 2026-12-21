import { describe, expect, it } from "vitest";
import { daysSince, FOLLOW_UP_DAYS, FOLLOW_UP_ROWS, lateTasks, staleSince } from "./dashboard-followups-model";

// PILOT-F7.D18 (#528): the late tasks of the block Follow up, and the moment that makes a lead wait.

const NOW = Date.parse("2026-12-20T18:00:00Z");
const DAY_MS = 86_400_000;
const task = (id: string, daysAgo: number | null, done = false) => ({
  id,
  dueAt: daysAgo === null ? null : new Date(NOW - daysAgo * DAY_MS).toISOString(),
  doneAt: done ? new Date(NOW).toISOString() : null,
});

describe("the block Follow up", () => {
  it("waits for a lead with no change for three days", () => {
    expect(FOLLOW_UP_DAYS).toBe(3);
    expect(staleSince(NOW)).toBe("2026-12-17T18:00:00.000Z");
    expect(daysSince("2026-12-16T17:00:00Z", NOW)).toBe(4);
  });

  it("lists the late open tasks, the one due longest ago first, at most five", () => {
    const rows = [task("t1", 1), task("t2", 5), task("t3", -1), task("t4", null), task("t5", 9, true), task("t6", 3)];
    expect(lateTasks(rows, NOW).map((row) => row.id)).toEqual(["t2", "t6", "t1"]);
    const many = Array.from({ length: 8 }, (_, index) => task(`m${index}`, index + 1));
    expect(lateTasks(many, NOW)).toHaveLength(FOLLOW_UP_ROWS);
  });
});
