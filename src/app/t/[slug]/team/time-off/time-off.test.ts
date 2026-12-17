import { describe, expect, it } from "vitest";
import { isWholeDays, listPeriod, shownSpan, spanOf, valuesOf, type TimeOffRow } from "./time-off-model";

const ZONE = "America/Los_Angeles";
const entry = (startsAt: string, endsAt: string): TimeOffRow => ({ id: "t", version: 1, kind: "sick", startsAt, endsAt, employee: { id: "e", fullName: "Lee Chan" } });

describe("time off", () => {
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

  it("lists from today on, or the past year", () => {
    expect(listPeriod(null, "2026-12-17", ZONE).from).toBe("2026-12-17T08:00:00.000Z");
    expect(listPeriod("past", "2026-12-17", ZONE).to).toBe("2026-12-17T08:00:00.000Z");
  });
});
