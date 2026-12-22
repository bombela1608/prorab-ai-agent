import { describe, expect, it } from "vitest";
import { copyPlan, namesText, shiftsHref, shiftText, spanOn, suggestedTimes, weekOf, weekPeriod, weekRows, type ShiftRow, type TimeOffEntry } from "./shifts-model";

const ZONE = "America/Los_Angeles";
const MONDAY = "2026-12-14";
const dina = { id: "e1", fullName: "Dina Roy" };
const lee = { id: "e2", fullName: "Lee Chan" };
const north = { id: "l1", name: "North" };
const shift = (employee: { id: string; fullName: string }, day: string, from: string, to: string, id = `${employee.id}-${day}`): ShiftRow => ({
  id,
  version: 1,
  ...spanOn(day, from, to, ZONE)!,
  employee,
  location: north,
});
const away = (employee: { id: string }, from: string, to: string): TimeOffEntry => ({
  id: `t-${from}`,
  kind: "vacation",
  startsAt: spanOn(from, "00:00", "00:00", ZONE)!.startsAt,
  endsAt: spanOn(to, "00:00", "00:00", ZONE)!.startsAt,
  employee,
});

describe("the week of the shifts page", () => {
  it("starts on the Monday of the address, or of today", () => {
    expect(weekOf("2026-12-17", "2026-12-01")).toBe(MONDAY);
    expect(weekOf(null, "2026-12-20")).toBe(MONDAY);
    expect(weekOf("next week", "2026-12-20")).toBe(MONDAY);
    expect(weekPeriod(MONDAY, ZONE)).toEqual({ from: "2026-12-14T08:00:00.000Z", to: "2026-12-21T08:00:00.000Z" });
  });

  it("writes a shift as the wireframe does, and puts an early end on the next day", () => {
    expect(shiftText(shift(dina, MONDAY, "08:00", "16:00"), ZONE)).toBe("8–16");
    expect(shiftText(shift(dina, MONDAY, "08:30", "12:15"), ZONE)).toBe("8:30–12:15");
    expect(spanOn(MONDAY, "22:00", "06:00", ZONE)).toEqual({ startsAt: "2026-12-15T06:00:00.000Z", endsAt: "2026-12-15T14:00:00.000Z" });
  });

  it("gives each employee a cell per day, with shifts, time off, and whether the opening hours count", () => {
    const rows = weekRows([dina, lee], [shift(dina, "2026-12-15", "08:00", "16:00")], [away(dina, "2026-12-17", "2026-12-19")], MONDAY, ZONE);
    expect(rows.map((row) => row.planned)).toEqual([true, false]);
    expect(rows[0].cells.map((cell) => cell.shifts.length)).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect(rows[0].cells.map((cell) => cell.timeOff !== null)).toEqual([false, false, false, true, true, false, false]);
    expect(rows[1].cells.every((cell) => cell.shifts.length === 0 && cell.timeOff === null)).toBe(true);
  });

  it("starts a new shift at the times of the employee's last shift, else at the usual day", () => {
    const rows = weekRows([dina, lee], [shift(dina, MONDAY, "12:00", "20:00")], [], MONDAY, ZONE);
    expect(suggestedTimes(rows[0], ZONE)).toEqual({ from: "12:00", to: "20:00" });
    expect(suggestedTimes(rows[1], ZONE)).toEqual({ from: "08:00", to: "16:00" });
  });

  it("copies last week a week later, and skips days with time off and shifts planned already", () => {
    const last = [shift(dina, "2026-12-07", "08:00", "16:00"), shift(dina, "2026-12-08", "08:00", "16:00"), shift(lee, "2026-12-09", "09:00", "13:00"), shift(lee, "2026-12-10", "22:00", "06:00")];
    const plan = copyPlan(last, [shift(lee, "2026-12-16", "12:00", "20:00")], [away(dina, "2026-12-15", "2026-12-16")], ZONE);
    expect(plan.copy.map((item) => [item.employee.fullName, item.day, item.locationId])).toEqual([
      ["Dina Roy", "2026-12-14", "l1"],
      ["Lee Chan", "2026-12-17", "l1"],
    ]);
    expect(plan.copy[1]).toMatchObject({ startsAt: "2026-12-18T06:00:00.000Z", endsAt: "2026-12-18T14:00:00.000Z" });
    expect(plan.away.map((item) => item.day)).toEqual(["2026-12-15"]);
    expect(plan.planned.map((item) => item.day)).toEqual(["2026-12-16"]);
  });

  it("lists three names, then how many more", () => {
    const more = (shown: string, count: number) => `${shown} and ${count} more`;
    expect(namesText(["A", "B"], more)).toBe("A, B");
    expect(namesText(["A", "B", "C", "D", "E"], more)).toBe("A, B, C and 2 more");
  });

  it("keeps this week and the first location out of the address", () => {
    expect(shiftsHref("alpha", { week: null, location: null })).toBe("/t/alpha/team/shifts");
    expect(shiftsHref("alpha", { week: MONDAY, location: "l2" })).toBe("/t/alpha/team/shifts?week=2026-12-14&location=l2");
  });
});
