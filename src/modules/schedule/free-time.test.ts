import { describe, expect, it } from "vitest";
import { freeSlots, withinOpeningHours, type Busy } from "./free-time";

const ZONE = "America/Los_Angeles";
const closed = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const local = (instant: Date) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(instant);
const DAY_MS = 86_400_000;
/** From the day before to the day after: only the weekday of the date has opening hours. */
const day = (date: string) => ({ from: new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS), to: new Date(Date.parse(`${date}T00:00:00Z`) + 2 * DAY_MS) });

function slots(date: string, hours: { from: string; to: string }[], durationMinutes: number, busy: Busy[] = [], employeeIds = ["a"]) {
  const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(`${date}T00:00:00Z`).getUTCDay()];
  return freeSlots({ hours: { weekly: { ...closed, [weekday]: hours } }, zone: ZONE, ...day(date), earliest: new Date(0), durationMinutes, employeeIds, busy, limit: 50 });
}

describe("free times", () => {
  it("start on quarter hours and fit the whole duration into the opening hours", () => {
    const found = slots("2026-12-14", [{ from: "09:00", to: "10:30" }], 60);
    expect(found.map((slot) => local(slot.startsAt))).toEqual(["09:00", "09:15", "09:30"]);
    expect(found.every((slot) => slot.endsAt.getTime() - slot.startsAt.getTime() === 3_600_000)).toBe(true);
  });

  // MVP-B7, done when 2: on both days of the year when the clock changes, the free times match the opening hours in
  // local time. In 2026 the clock goes forward on March 8 and back on November 1 in Los Angeles.
  it("skip the hour the clock jumps over in spring", () => {
    const found = slots("2026-03-08", [{ from: "01:00", to: "04:00" }], 30);
    expect(found.map((slot) => local(slot.startsAt))).toEqual(["01:00", "01:15", "01:30", "01:45", "03:00", "03:15", "03:30"]);
  });

  it("give each local time once on the day the clock goes back", () => {
    const found = slots("2026-11-01", [{ from: "00:00", to: "03:00" }], 60);
    expect(found.map((slot) => local(slot.startsAt))).toEqual(["00:00", "00:15", "00:30", "00:45", "01:00", "01:15", "01:30", "01:45", "02:00"]);
    expect(found.map((slot) => slot.startsAt.getTime())).toEqual([...found.map((slot) => slot.startsAt.getTime())].sort((a, b) => a - b));
  });

  it("leave out employees who are busy, and times when nobody is free", () => {
    const nine = new Date("2026-12-14T17:00:00Z").getTime();
    const busy: Busy[] = [{ employeeId: "a", from: nine, to: nine + 3_600_000 }];
    const found = slots("2026-12-14", [{ from: "09:00", to: "11:00" }], 60, busy, ["a", "b"]);
    expect(found.map((slot) => [local(slot.startsAt), slot.employeeIds.join(",")])).toEqual([
      ["09:00", "b"],
      ["09:15", "b"],
      ["09:30", "b"],
      ["09:45", "b"],
      ["10:00", "a,b"],
    ]);
    expect(slots("2026-12-14", [{ from: "09:00", to: "10:00" }], 60, busy)).toEqual([]);
  });

  // Issue #121: a long search of a busy team costs a binary search per employee and start, not a walk of all busy times.
  it("search 62 busy days of a team quickly", () => {
    const team = Array.from({ length: 12 }, (_, index) => `e${index}`);
    const from = new Date("2027-01-01T00:00:00Z");
    const to = new Date(from.getTime() + 62 * DAY_MS);
    const quarter = 15 * 60_000;
    const busy: Busy[] = [];
    // Everyone is busy in every quarter hour, but the very last one: one free time at the end.
    for (let start = from.getTime(); start < to.getTime() - quarter; start += quarter) for (const employeeId of team) busy.push({ employeeId, from: start, to: start + quarter });
    const open = Object.fromEntries(Object.keys(closed).map((weekday) => [weekday, [{ from: "00:00", to: "24:00" }]]));
    const started = performance.now();
    const found = freeSlots({ hours: { weekly: open as typeof closed }, zone: "UTC", from, to, earliest: from, durationMinutes: 15, employeeIds: team, busy, limit: 50 });
    const elapsed = performance.now() - started;
    expect(found.map((slot) => slot.startsAt.getTime())).toEqual([to.getTime() - quarter]);
    // The walk of all busy times took about 16 s; the binary search takes well under 1 s, and a loaded CI runner needed 1.2 s.
    const SEARCH_LIMIT_MS = 5_000;
    expect(elapsed).toBeLessThan(SEARCH_LIMIT_MS);
  });

  it("knows whether a visit lies in the opening hours", () => {
    const hours = {
      weekly: {
        ...closed,
        mon: [
          { from: "08:00", to: "12:00" },
          { from: "13:00", to: "18:00" },
        ],
      },
    };
    expect(withinOpeningHours(hours, ZONE, new Date("2026-12-14T17:00:00Z"), new Date("2026-12-14T18:00:00Z"))).toBe(true);
    expect(withinOpeningHours(hours, ZONE, new Date("2026-12-14T19:30:00Z"), new Date("2026-12-14T21:30:00Z"))).toBe(false);
  });
});
