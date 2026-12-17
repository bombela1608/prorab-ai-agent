import { describe, expect, it } from "vitest";
import { businessHoursSchema, CLOSED_EVERY_DAY, dayProblems } from "./business-hours";

describe("intervals of one day", () => {
  it("accepts several intervals that do not touch each other, and 24:00 as an end", () => {
    expect(dayProblems([{ from: "09:00", to: "12:00" }, { from: "13:00", to: "17:00" }, { from: "20:00", to: "24:00" }])).toEqual([]);
  });

  it("accepts an interval that starts where the one before ends", () => {
    expect(dayProblems([{ from: "13:00", to: "17:00" }, { from: "09:00", to: "13:00" }])).toEqual([]);
  });

  it("refuses an interval past midnight and advises the next day", () => {
    expect(dayProblems([{ from: "22:00", to: "02:00" }])).toEqual([{ index: 0, part: "to", reason: "after_midnight" }]);
  });

  it("refuses an interval that ends at its start", () => {
    expect(dayProblems([{ from: "09:00", to: "09:00" }])).toEqual([{ index: 0, part: "to", reason: "ends_at_start" }]);
  });

  it("names the later of two overlapping intervals, whatever their order", () => {
    expect(dayProblems([{ from: "12:00", to: "17:00" }, { from: "09:00", to: "13:00" }])).toEqual([{ index: 0, part: "from", reason: "overlap" }]);
  });

  it("leaves unfinished times to the format check", () => {
    expect(dayProblems([{ from: "", to: "" }, { from: "9:00", to: "17:00" }])).toEqual([]);
  });
});

describe("opening hours", () => {
  it("gives the reason of a refused day to the error", () => {
    const hours = { ...CLOSED_EVERY_DAY, weekly: { ...CLOSED_EVERY_DAY.weekly, fri: [{ from: "09:00", to: "13:00" }, { from: "12:00", to: "17:00" }] } };
    const result = businessHoursSchema.safeParse(hours);
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ["weekly", "fri", 1, "from"], params: { reason: "overlap" } })]);
  });
});
