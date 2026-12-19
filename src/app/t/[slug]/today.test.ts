import { describe, expect, it } from "vitest";
import { visitTime } from "./today-model";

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
