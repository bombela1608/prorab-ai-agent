import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatMoment } from "@/ui/format";
import { filterEmployees, isWholeDays, listPeriods, shownSpan, spanOf, valuesOf, visitsInside, type TimeOffRow } from "./time-off-model";

const ZONE = "America/Los_Angeles";
const entry = (startsAt: string, endsAt: string): TimeOffRow => ({ id: "t", version: 1, kind: "sick", startsAt, endsAt, employee: { id: "e", fullName: "Lee Chan" } });

describe("time off", () => {
  // Dates of this year are shown without the year, so the test runs in December 2026, the year of its dates.
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-16T20:00:00Z"), toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  it("stores whole days from the first midnight to the midnight after the last day", () => {
    const span = spanOf({ fromDate: "2026-12-18", toDate: "2026-12-19", allDay: true, fromTime: "", toTime: "" }, ZONE)!;
    expect(span).toEqual({ startsAt: "2026-12-18T08:00:00.000Z", endsAt: "2026-12-20T08:00:00.000Z" });
    expect(isWholeDays(span, ZONE)).toBe(true);
    expect(shownSpan(span, ZONE)).toEqual({ from: "December 18", to: "December 19" });
  });

  it("stores some hours of a day, and refuses an end before the start", () => {
    expect(spanOf({ fromDate: "2026-12-18", toDate: "2026-12-18", allDay: false, fromTime: "15:00", toTime: "18:00" }, ZONE)).toEqual({
      startsAt: "2026-12-18T23:00:00.000Z",
      endsAt: "2026-12-19T02:00:00.000Z",
    });
    expect(spanOf({ fromDate: "2026-12-18", toDate: "2026-12-18", allDay: false, fromTime: "15:00", toTime: "10:00" }, ZONE)).toBeNull();
    expect(spanOf({ fromDate: "2026-12-19", toDate: "2026-12-18", allDay: true, fromTime: "", toTime: "" }, ZONE)).toBeNull();
  });

  it("has no span for a time or date that is not filled in or not real", () => {
    expect(spanOf({ fromDate: "2026-12-18", toDate: "2026-12-18", allDay: false, fromTime: "", toTime: "18:00" }, ZONE)).toBeNull();
    expect(spanOf({ fromDate: "2026-12-18", toDate: "2026-12-18", allDay: false, fromTime: "15:00", toTime: "1" }, ZONE)).toBeNull();
    expect(spanOf({ fromDate: "2026-02-27", toDate: "2026-02-30", allDay: true, fromTime: "", toTime: "" }, ZONE)).toBeNull();
  });

  it("gives the form back the values that were saved", () => {
    expect(valuesOf(entry("2026-12-18T08:00:00.000Z", "2026-12-20T08:00:00.000Z"), ZONE, "2026-12-17")).toMatchObject({
      fromDate: "2026-12-18",
      toDate: "2026-12-19",
      allDay: true,
      kind: "sick",
      employeeId: "e",
    });
    expect(valuesOf(entry("2026-12-18T23:00:00.000Z", "2026-12-19T02:00:00.000Z"), ZONE, "2026-12-17")).toMatchObject({
      fromDate: "2026-12-18",
      toDate: "2026-12-18",
      allDay: false,
      fromTime: "15:00",
      toTime: "18:00",
    });
    expect(valuesOf(null, ZONE, "2026-12-17", "e2")).toMatchObject({ fromDate: "2026-12-17", toDate: "2026-12-17", allDay: true, employeeId: "e2" });
  });

  it("lists from today on, or the past year, in parts that timeOff accepts", () => {
    const ahead = listPeriods(null, "2026-12-17", ZONE);
    expect(ahead[0].from).toBe("2026-12-17T08:00:00.000Z");
    expect(ahead.at(-1)!.to).toBe("2027-12-18T08:00:00.000Z");
    expect(listPeriods("past", "2026-12-17", ZONE).at(-1)!.to).toBe("2026-12-17T08:00:00.000Z");
    for (const [index, period] of ahead.entries()) {
      // Each part is within 62 days, also across a change of clock, and starts where the one before ends.
      expect(Date.parse(period.to) - Date.parse(period.from)).toBeLessThanOrEqual(62 * 86_400_000);
      if (index > 0) expect(period.from).toBe(ahead[index - 1].to);
    }
  });
});

describe("time off, #159", () => {
  it("counts every visit inside an entry, past the 100 loaded", () => {
    const nodes = [{ startsAt: "2026-12-21T17:00:00.000Z" }];
    expect(visitsInside({ nodes, totalCount: 130, pageInfo: { hasNextPage: true } }, ZONE)).toEqual({ count: 130, times: `${formatMoment(nodes[0].startsAt, ZONE)}, …` });
    expect(visitsInside({ nodes, totalCount: null, pageInfo: { hasNextPage: false } }, ZONE).count).toBe(1);
  });

  it("filters by those who left within the past year too, not by those who left before", () => {
    const people = [
      { id: "now", leftOn: null },
      { id: "recent", leftOn: "2026-06-30" },
      { id: "long-ago", leftOn: "2024-01-31" },
    ];
    expect(filterEmployees(people, "2026-12-19").map((person) => person.id)).toEqual(["now", "recent"]);
  });
});
