import { describe, expect, it } from "vitest";
import { choiceHref, dashboardChoice, periodDays, savedQuery, savedValue } from "./dashboard-filters-model";

// PILOT-F7.D25: the period and location of the first screen.

const LOCATIONS = [{ id: "loc-a" }, { id: "loc-b" }];

describe("the days of a period", () => {
  it("end today and start on Monday, the 1st, 30 days back or the first day of the quarter", () => {
    // 2026-12-17 is a Thursday.
    expect(periodDays("week", "2026-12-17")).toEqual({ from: "2026-12-14", to: "2026-12-17" });
    expect(periodDays("week", "2026-12-14")).toEqual({ from: "2026-12-14", to: "2026-12-14" });
    expect(periodDays("week", "2026-12-20")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(periodDays("month", "2026-12-17")).toEqual({ from: "2026-12-01", to: "2026-12-17" });
    expect(periodDays("last30", "2026-12-17")).toEqual({ from: "2026-11-18", to: "2026-12-17" });
    expect(periodDays("quarter", "2026-12-17")).toEqual({ from: "2026-10-01", to: "2026-12-17" });
    expect(periodDays("quarter", "2026-04-01")).toEqual({ from: "2026-04-01", to: "2026-04-01" });
    expect(periodDays("quarter", "2026-03-31")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
  });
});

describe("the choice of the first screen", () => {
  it("is this month and all locations without an address or a saved choice", () => {
    expect(dashboardChoice({}, {}, LOCATIONS)).toEqual({ period: "month", locationId: null });
  });

  it("takes the address before the saved choice", () => {
    const saved = savedQuery(savedValue({ period: "quarter", locationId: "loc-b" }));
    expect(dashboardChoice({}, saved, LOCATIONS)).toEqual({ period: "quarter", locationId: "loc-b" });
    expect(dashboardChoice({ period: "week" }, saved, LOCATIONS)).toEqual({ period: "week", locationId: null });
  });

  it("drops a location the person may not see and a period that does not exist", () => {
    expect(dashboardChoice({ period: "year", location: "loc-z" }, {}, LOCATIONS)).toEqual({ period: "month", locationId: null });
    expect(dashboardChoice({ location: "loc-a" }, {}, [{ id: "loc-b" }])).toEqual({ period: "month", locationId: null });
  });

  it("is written into the address", () => {
    expect(choiceHref("/t/acme", { period: "last30", locationId: "loc-a" })).toBe("/t/acme?period=last30&location=loc-a");
    expect(choiceHref("/t/acme", { period: "month", locationId: null })).toBe("/t/acme?period=month");
  });
});
