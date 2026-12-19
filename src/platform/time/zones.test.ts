import { describe, expect, it } from "vitest";
import { dateInZone, dayInZone, zonedToUtc, zonedToUtcOrThrow } from "./zones";

describe("times of a zone", () => {
  it("turns a local time into UTC, in summer and in winter", () => {
    expect(zonedToUtc("2026-07-01", "09:00", "America/Los_Angeles")?.toISOString()).toBe("2026-07-01T16:00:00.000Z");
    expect(zonedToUtc("2026-12-16", "09:00", "America/Los_Angeles")?.toISOString()).toBe("2026-12-16T17:00:00.000Z");
    expect(zonedToUtc("2026-12-16", "09:00", "UTC")?.toISOString()).toBe("2026-12-16T09:00:00.000Z");
  });

  it("moves a time that the clock skips forward by the hour", () => {
    expect(zonedToUtc("2026-03-08", "02:30", "America/Los_Angeles")?.toISOString()).toBe("2026-03-08T10:30:00.000Z");
  });

  it("gives the local date of an instant", () => {
    expect(dateInZone(new Date("2026-12-17T05:00:00Z"), "America/Los_Angeles")).toBe("2026-12-16");
    expect(dateInZone(new Date("2026-12-17T05:00:00Z"), "Europe/Berlin")).toBe("2026-12-17");
  });

  it("gives a local day of 23 hours on the day the clock goes forward", () => {
    const day = dayInZone(new Date("2026-03-08T20:00:00Z"), "America/Los_Angeles");
    expect(day.date).toBe("2026-03-08");
    expect(day.to.getTime() - day.from.getTime()).toBe(23 * 3_600_000);
  });
});

describe("a time that exists twice", () => {
  it("is the earlier one, when the clock goes back", () => {
    expect(zonedToUtc("2026-11-01", "01:30", "America/Los_Angeles")?.toISOString()).toBe("2026-11-01T08:30:00.000Z");
  });
});

describe("a date or time that is not real", () => {
  it.each([
    ["an empty time", "2026-12-16", ""],
    ["a partial time", "2026-12-16", "09"],
    ["a time without leading zero", "2026-12-16", "9:00"],
    ["an hour past the day", "2026-12-16", "24:00"],
    ["a minute past the hour", "2026-12-16", "09:60"],
    ["an empty date", "", "09:00"],
    ["a partial date", "2026-12", "09:00"],
    ["a day the month does not have", "2026-02-30", "09:00"],
  ])("is refused as null: %s", (_, date, time) => {
    expect(zonedToUtc(date, time, "America/Los_Angeles")).toBeNull();
  });

  it("is thrown as a defect where the code made the date and time itself", () => {
    expect(() => zonedToUtcOrThrow("2026-12-16", "", "UTC")).toThrow("is not a local date and time");
    expect(zonedToUtcOrThrow("2026-12-16", "09:00", "UTC").toISOString()).toBe("2026-12-16T09:00:00.000Z");
  });
});
