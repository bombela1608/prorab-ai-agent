import { describe, expect, it } from "vitest";
import { barPlace, crewLanes, lineOf, visitTime } from "./today-model";

const ZONE = "America/Los_Angeles";
const DATE = "2026-12-15";

describe("the time of a visit today", () => {
  it("shows hours for a visit within the day", () => {
    expect(visitTime({ startsAt: "2026-12-15T17:00:00.000Z", endsAt: "2026-12-15T18:30:00.000Z" }, DATE, ZONE)).toBe("09:00–10:30");
  });

  it("shows the date of a start or end on another day", () => {
    // Dec 14 22:00 to Dec 15 02:00, and Dec 15 22:00 to Dec 16 01:00.
    expect(visitTime({ startsAt: "2026-12-15T06:00:00.000Z", endsAt: "2026-12-15T10:00:00.000Z" }, DATE, ZONE)).toBe("Dec 14, 22:00–02:00");
    expect(visitTime({ startsAt: "2026-12-16T06:00:00.000Z", endsAt: "2026-12-16T09:00:00.000Z" }, DATE, ZONE)).toBe("22:00–Dec 16, 01:00");
  });

  it("counts an end at midnight as the end of the day", () => {
    expect(visitTime({ startsAt: "2026-12-16T06:00:00.000Z", endsAt: "2026-12-16T08:00:00.000Z" }, DATE, ZONE)).toBe("22:00–00:00");
  });
});

// PILOT-F7.D14 (#524), "Done when": 3 employees with 4 visits show 3 lanes and 4 bars at the right times; two visits of
// one employee that overlap stand side by side.
describe("the lanes of the view By crew", () => {
  const ana = { id: "e1", fullName: "Ana Diaz" };
  const ben = { id: "e2", fullName: "Ben Cole" };
  const cy = { id: "e3", fullName: "Cy Moss" };
  const visit = (id: string, from: string, to: string, assignees: { id: string; fullName: string }[]) => ({ id, startsAt: `${DATE}T${from}:00.000Z`, endsAt: `${DATE}T${to}:00.000Z`, assignees });

  it("give each employee with a visit a lane, by name, and each visit a bar", () => {
    const lanes = crewLanes([visit("v1", "17:00", "18:00", [cy]), visit("v2", "18:00", "19:00", [ana]), visit("v3", "20:00", "21:00", [ben]), visit("v4", "16:00", "17:00", [ana])]);
    expect(lanes.map((lane) => lane.employee?.fullName)).toEqual(["Ana Diaz", "Ben Cole", "Cy Moss"]);
    expect(lanes.flatMap((lane) => lane.visits.map((entry) => entry.visit.id))).toEqual(["v4", "v2", "v3", "v1"]);
    expect(lanes.every((lane) => lane.rows === 1)).toBe(true);
  });

  it("put two visits of one employee that overlap in two rows, and visits with no one yet in the last lane", () => {
    const lanes = crewLanes([visit("v1", "17:00", "18:30", [ana]), visit("v2", "18:00", "19:00", [ana]), visit("v3", "17:00", "18:00", [])]);
    expect(lanes).toHaveLength(2);
    expect(lanes[0].rows).toBe(2);
    expect(lanes[0].visits.map((entry) => entry.row)).toEqual([0, 1]);
    expect(lanes[1].employee).toBeNull();
    expect(lanes[1].visits.map((entry) => entry.visit.id)).toEqual(["v3"]);
  });

  it("give a short visit a bar wide enough to tap, and the next visit its own row", () => {
    const lanes = crewLanes([visit("v1", "17:00", "17:15", [ana]), visit("v2", "17:15", "18:00", [ana])], 30);
    expect(lanes[0].visits.map((entry) => entry.row)).toEqual([0, 1]);
    expect(barPlace({ startsAt: "2026-12-15T17:00:00.000Z", endsAt: "2026-12-15T17:15:00.000Z" }, DATE, ZONE, { from: 480, to: 1080 }, 30)).toEqual({ left: 10, width: 5 });
  });

  it("place a bar at its time on the line from opening to closing", () => {
    // 09:00 to 10:30 in Los Angeles on a line from 08:00 to 18:00.
    expect(barPlace({ startsAt: "2026-12-15T17:00:00.000Z", endsAt: "2026-12-15T18:30:00.000Z" }, DATE, ZONE, { from: 480, to: 1080 })).toEqual({ left: 10, width: 15 });
  });
});

// #562: the time line of By crew reads the opening hours of each location in the zone of that location.
describe("the time line of By crew", () => {
  const WEEKDAY = [{ from: "08:00", to: "17:00" }];
  const hours = { weekly: { sun: WEEKDAY, mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: WEEKDAY }, exceptions: [] };
  // A short visit at 12:00 in Los Angeles, inside the hours of either location.
  const at = (id: string, timeZone: string) => ({ startsAt: "2026-12-15T20:00:00.000Z", endsAt: "2026-12-15T20:30:00.000Z", location: { id, timeZone, businessHours: hours } });

  it("runs from the first opening to the last closing of the locations, each in its own zone", () => {
    expect(lineOf([at("la", ZONE)], DATE, ZONE)).toEqual({ from: 480, to: 1020 });
    // 08:00 to 17:00 in New York is 05:00 to 14:00 in Los Angeles.
    expect(lineOf([at("ny", "America/New_York")], DATE, ZONE)).toEqual({ from: 300, to: 840 });
    expect(lineOf([at("la", ZONE), at("ny", "America/New_York")], DATE, ZONE)).toEqual({ from: 300, to: 1020 });
  });
});
