import { describe, expect, it } from "vitest";
import { closedHours, instantOf, isDate, lanesOf, minutesInDay, openHours, shownHours, snap, weekDates, type BusinessHours } from "./calendar-layout";

const ZONE = "America/Los_Angeles";
const HOURS: BusinessHours = {
  weekly: {
    mon: [
      { from: "08:00", to: "12:00" },
      { from: "13:00", to: "18:00" },
    ],
    sat: [{ from: "09:00", to: "14:00" }],
  },
  exceptions: [{ date: "2026-12-21", name: "Closed", hours: [] }],
};
const visit = (id: string, from: string, to: string) => ({ id, startsAt: `2026-12-14T${from}:00Z`, endsAt: `2026-12-14T${to}:00Z` });

describe("calendar layout", () => {
  it("puts the wall clock of the location on the grid, also on the day the clock goes back", () => {
    expect(minutesInDay("2026-12-14T17:30:00Z", "2026-12-14", ZONE)).toBe(9 * 60 + 30);
    // On 2026-11-01 the clock goes back at 02:00; 10:00 local is 18:00 UTC, not 17:00.
    expect(minutesInDay("2026-11-01T18:00:00Z", "2026-11-01", ZONE)).toBe(10 * 60);
    expect(minutesInDay("2026-12-13T23:00:00Z", "2026-12-14", ZONE)).toBe(0);
    expect(minutesInDay("2026-12-15T09:00:00Z", "2026-12-14", ZONE)).toBe(1440);
    expect(instantOf("2026-11-01", 10 * 60, ZONE)).toBe("2026-11-01T18:00:00.000Z");
  });

  it("gives the opening hours of the weekday, or of an exception on the date", () => {
    expect(openHours(HOURS, "2026-12-14")).toEqual([
      { from: 480, to: 720 },
      { from: 780, to: 1080 },
    ]);
    expect(openHours(HOURS, "2026-12-21")).toEqual([]);
    expect(openHours(HOURS, "2026-12-15")).toEqual([]);
  });

  it("marks the closed hours around and between the opening hours", () => {
    expect(closedHours(HOURS, "2026-12-14", { from: 420, to: 1140 })).toEqual([
      { from: 420, to: 480 },
      { from: 720, to: 780 },
      { from: 1080, to: 1140 },
    ]);
    expect(closedHours(HOURS, "2026-12-21", { from: 480, to: 1080 })).toEqual([{ from: 480, to: 1080 }]);
  });

  it("shows the hours from the first opening to the last closing, widened for visits outside", () => {
    expect(shownHours(HOURS, ["2026-12-14"], [], ZONE)).toEqual({ from: 480, to: 1080 });
    // A visit 19:15 to 20:10 local widens the end to 21:00.
    expect(shownHours(HOURS, ["2026-12-14"], [{ startsAt: "2026-12-15T03:15:00Z", endsAt: "2026-12-15T04:10:00Z" }], ZONE)).toEqual({ from: 480, to: 1260 });
    expect(shownHours({ weekly: {} }, ["2026-12-15"], [], ZONE)).toEqual({ from: 480, to: 1080 });
  });

  // #562: a location in another zone than the grid opens at its own wall-clock hours.
  it("reads the opening hours in the zone of their location", () => {
    // 08:00 to 18:00 in Los Angeles is 10:00 to 20:00 in Chicago.
    expect(shownHours(HOURS, ["2026-12-14"], [], "America/Chicago", ZONE)).toEqual({ from: 600, to: 1200 });
    expect(shownHours(HOURS, ["2026-12-14"], [], ZONE, ZONE)).toEqual({ from: 480, to: 1080 });
  });

  it("puts overlapping visits side by side and others in full width", () => {
    const lanes = lanesOf([visit("a", "17:00", "19:00"), visit("b", "18:00", "18:30"), visit("c", "18:30", "20:00"), visit("d", "21:00", "22:00")]);
    expect(lanes.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.get("b")).toEqual({ lane: 1, lanes: 2 });
    expect(lanes.get("c")).toEqual({ lane: 1, lanes: 2 });
    expect(lanes.get("d")).toEqual({ lane: 0, lanes: 1 });
  });

  it("rounds to steps of 15 minutes, gives the week from Monday and checks dates", () => {
    expect(snap(607)).toBe(600);
    expect(snap(608)).toBe(615);
    expect(weekDates("2026-12-17")).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(isDate("2026-02-30")).toBe(false);
    expect(isDate("2026-12-17")).toBe(true);
  });
});
