import { describe, expect, it } from "vitest";
import { businessHoursSchema, CLOSED_EVERY_DAY, dayProblems, hoursForForm } from "./business-hours";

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

describe("hoursForForm (#378)", () => {
  it("gives each weekday a list and the exceptions a list, whatever was stored", () => {
    expect(hoursForForm({ weekly: { mon: [{ from: "09:00", to: "17:00" }], sun: null } })).toEqual({
      weekly: { mon: [{ from: "09:00", to: "17:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
      exceptions: [],
    });
  });

  it("reads null or a value that is no object as closed every day", () => {
    expect(hoursForForm(null)).toEqual(CLOSED_EVERY_DAY);
    expect(hoursForForm("09-17")).toEqual(CLOSED_EVERY_DAY);
  });

  it("keeps the exceptions, with a list of hours and the day of a stored date and time", () => {
    expect(hoursForForm({ weekly: {}, exceptions: [{ date: "2026-12-25T00:00:00.000Z", name: "Christmas", hours: null }] }).exceptions).toEqual([
      { date: "2026-12-25", name: "Christmas", hours: [] },
    ]);
  });

  it("keeps a wrong time as it is, so the person sees it marked at its field", () => {
    expect(hoursForForm({ weekly: { mon: [{ from: "09:00:00", to: null }] } }).weekly.mon).toEqual([{ from: "09:00:00", to: "" }]);
  });
});
