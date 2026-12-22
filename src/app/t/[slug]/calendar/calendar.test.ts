import { describe, expect, it } from "vitest";
import { movedAssignees } from "./calendar-view";
import { formatMoment } from "@/ui/format";
import { calendarHref, calendarState, locationChoice, matching, worksOn } from "./calendar-paths";
import { awayDuring, canMove, conflictTexts, endText, occurredAt, otherPlannedDay, sameOr, stepsOf, stepTime, travelText, type Visit } from "./visit-model";

const ZONE = "America/Los_Angeles";
const NOW = Date.parse("2026-12-17T20:00:00Z"); // 12:00 in Los Angeles

const visit = (fields: Partial<Visit>): Visit =>
  ({
    id: "v",
    version: 1,
    status: "SCHEDULED",
    kind: "ON_SITE",
    allowedEvents: [],
    startsAt: "2026-12-17T18:00:00Z",
    endsAt: "2026-12-17T19:00:00Z",
    holdExpiresAt: null,
    order: null,
    address: null,
    assignees: [{ id: "e1", fullName: "Dina Roy" }],
    conflicts: [],
    travelMinutesAfter: null,
    ...fields,
  }) as Visit;

describe("calendar", () => {
  it("keeps day, view, search and page in the address, leaving out the defaults", () => {
    const state = calendarState({ day: "2026-12-18", view: "week", search: " Alex ", page: "2" }, "2026-12-17");
    expect(state).toEqual({ day: "2026-12-18", view: "week", search: "Alex", page: 2, location: null });
    expect(calendarHref("alpha", state, "2026-12-17")).toBe("/t/alpha/calendar?day=2026-12-18&view=week&search=Alex&page=2");
    expect(calendarHref("alpha", calendarState({ day: "2026-02-30", page: "-1" }, "2026-12-17"), "2026-12-17")).toBe("/t/alpha/calendar");
  });

  it("shows employees without a last working day in the past, and finds them by name or position", () => {
    expect(worksOn({ leftOn: null }, "2026-12-17")).toBe(true);
    expect(worksOn({ leftOn: "2026-12-17" }, "2026-12-17")).toBe(true);
    expect(worksOn({ leftOn: "2026-12-16" }, "2026-12-17")).toBe(false);
    const people = [
      { fullName: "Dina Roy", position: "Plumber" },
      { fullName: "Lee Chan", position: "Electrician" },
    ];
    expect(matching(people, "plumb").map((person) => person.fullName)).toEqual(["Dina Roy"]);
  });

  it("drags only visits that can be moved and have not started", () => {
    expect(canMove(visit({ allowedEvents: ["rescheduled"] }), true)).toBe(true);
    expect(canMove(visit({ allowedEvents: ["rescheduled"] }), false)).toBe(false);
    expect(canMove(visit({ status: "IN_PROGRESS", allowedEvents: [] }), true)).toBe(false);
    expect(stepsOf(visit({ allowedEvents: ["started", "rescheduled", "departed"] }))).toEqual(["departed", "started"]);
  });

  it("marks a visit when an employee of it has time off then", () => {
    const off = { id: "t", kind: "sick", startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-18T08:00:00Z", employee: { id: "e1" } };
    expect(awayDuring(visit({}), [off]).map((employee) => employee.fullName)).toEqual(["Dina Roy"]);
    expect(awayDuring(visit({}), [{ ...off, employee: { id: "e2" } }])).toEqual([]);
  });

  it("takes a step now or at a local time of the last 24 hours", () => {
    expect(occurredAt({ when: "now", at: "" }, ZONE, NOW)).toEqual({ value: "2026-12-17T20:00:00.000Z" });
    expect(occurredAt({ when: "earlier", at: "2026-12-17T09:30" }, ZONE, NOW)).toEqual({ value: "2026-12-17T17:30:00.000Z" });
    expect(occurredAt({ when: "earlier", at: "2026-12-16T11:59" }, ZONE, NOW)).toEqual({ problem: "Choose a time in the last 24 hours." });
    expect(occurredAt({ when: "earlier", at: "2026-12-17T12:06" }, ZONE, NOW)).toEqual({ problem: "This time is in the future." });
    expect(occurredAt({ when: "earlier", at: "2026-12-17T12:05" }, ZONE, NOW)).toHaveProperty("value");
  });

  it("refuses a local time that is not complete", () => {
    expect(occurredAt({ when: "earlier", at: "2026-12-17T" }, ZONE, NOW)).toEqual({ problem: "Fill this in." });
    expect(occurredAt({ when: "earlier", at: "2026-12-17T1" }, ZONE, NOW)).toEqual({ problem: "This value cannot be used. Check it and try again." });
  });

  it("replaces only the employee of the dragged column, and keeps the others", () => {
    const two = visit({
      assignees: [
        { id: "e1", fullName: "Dina Roy" },
        { id: "e2", fullName: "Lee Chan" },
      ],
    });
    const team = [{ id: "e3", fullName: "Sam Ortiz" }];
    const move = { id: "v", startsAt: two.startsAt, endsAt: two.endsAt };
    expect(movedAssignees(two, { ...move, fromResourceId: "e2", toResourceId: "e3" }, team).map((employee) => employee.id)).toEqual(["e1", "e3"]);
    expect(movedAssignees(two, { ...move, fromResourceId: "e2", toResourceId: "e1" }, team).map((employee) => employee.id)).toEqual(["e1"]);
  });

  // #238: a start on another day asks first, with the planned day in the time zone of the location.
  it("names the planned day of a visit that is not today, and nothing on its day", () => {
    expect(otherPlannedDay({ startsAt: "2026-12-17T23:30:00Z" }, ZONE, new Date(NOW))).toBeNull();
    expect(otherPlannedDay({ startsAt: "2026-12-18T09:00:00Z" }, ZONE, new Date(NOW))).toBe("December 18, 2026");
    expect(otherPlannedDay({ startsAt: "2026-12-16T20:00:00Z" }, ZONE, new Date(NOW))).toBe("December 16, 2026");
  });
});

// #161: the review of the calendar.
describe("the location of the calendar", () => {
  const north = { id: "n", name: "North" };
  const south = { id: "s", name: "South" };
  it("is the one in the address, else the first of the person's own, else the first", () => {
    expect(locationChoice([north, south], "s", [])).toEqual({ location: south, shown: [north, south], asked: "s" });
    expect(locationChoice([north, south], null, [])).toEqual({ location: north, shown: [north, south], asked: null });
    expect(locationChoice([north, south], null, ["s"])).toEqual({ location: south, shown: [south], asked: null });
  });

  it("forgets a location that no longer exists or is out of reach, so links and live updates do not keep it", () => {
    expect(locationChoice([north, south], "gone", [])).toEqual({ location: north, shown: [north, south], asked: null });
    expect(locationChoice([north, south], "n", ["s"])).toEqual({ location: south, shown: [south], asked: null });
    expect(locationChoice([], "n", [])).toEqual({ location: undefined, shown: [], asked: null });
  });
});

describe("the end of a visit", () => {
  it("shows only the time on the day it starts, and the day too on another", () => {
    expect(endText(visit({ startsAt: "2026-12-17T18:00:00Z", endsAt: "2026-12-17T19:30:00Z" }), ZONE)).toBe("11:30");
    expect(endText(visit({ startsAt: "2026-12-17T18:00:00Z", endsAt: "2026-12-18T19:30:00Z" }), ZONE)).toBe(formatMoment("2026-12-18T19:30:00Z", ZONE));
  });
});

describe("a step time chosen as earlier", () => {
  it("that became too old by the time it is sent is refused on its field, not replaced by now", () => {
    const choice = { when: "earlier" as const, at: "2026-12-16T12:05" };
    const tooLate = NOW + 24 * 60 * 60 * 1000;
    expect(stepTime(choice, ZONE, tooLate)).toEqual({ kind: "refused", errors: [{ code: "VALIDATION", reason: null, message: "Choose a time in the last 24 hours.", field: ["at"] }], current: null });
    expect(stepTime(choice, ZONE, NOW)).toEqual({ value: "2026-12-16T20:05:00.000Z" });
  });
});

describe("time off loaded again", () => {
  it("keeps the copy the page has when nothing changed, so the calendar does not draw it again", () => {
    const before = [{ id: "a", kind: "SICK", startsAt: "x", endsAt: "y", employee: { id: "e" } }];
    const same = JSON.parse(JSON.stringify(before)) as typeof before;
    expect(sameOr(before, same)).toBe(before);
    const changed = [{ ...before[0], endsAt: "z" }];
    expect(sameOr(before, changed)).toBe(changed);
    expect(sameOr(undefined, changed)).toBe(changed);
  });
});

// PILOT-F8.4 (#455): the calendar names each reason why a visit no longer fits, and the travel after it.
describe("visits that no longer fit", () => {
  const off = { id: "t", kind: "SICK", startsAt: "2026-12-17T17:00:00Z", endsAt: "2026-12-17T20:00:00Z", employee: { id: "e1" } };

  it("names the reasons of the server in their order", () => {
    expect(conflictTexts(visit({ conflicts: ["outside_hours", "skill_missing", "travel_time"] }), [])).toEqual(["Outside working hours", "Missing skill", "Too little time to travel"]);
    expect(conflictTexts(visit({}), [])).toEqual([]);
    expect(conflictTexts(visit({ conflicts: ["new_reason"] }), [])).toEqual(["No longer fits"]);
  });

  it("adds time off that the server does not name, once", () => {
    expect(conflictTexts(visit({ status: "IN_PROGRESS" }), [off])).toEqual(["In time off"]);
    expect(conflictTexts(visit({ conflicts: ["outside_hours", "skill_missing"] }), [off])).toEqual(["Outside working hours", "In time off", "Missing skill"]);
    expect(conflictTexts(visit({ conflicts: ["time_off"] }), [off])).toEqual(["In time off"]);
  });

  it("gives the travel to the next visit, not at the same place", () => {
    expect(travelText(visit({ travelMinutesAfter: 30 }))).toBe("30 min to the next visit");
    expect(travelText(visit({ travelMinutesAfter: 0 }))).toBeNull();
    expect(travelText(visit({}))).toBeNull();
  });
});
