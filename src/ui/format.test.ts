import { describe, expect, it } from "vitest";
import { currencySymbol, formatAge, formatCalendarDay, formatDate, formatDuration, formatMoney, moneyText, parseMoney } from "./format";

describe("money", () => {
  it("reads what a person types as cents", () => {
    expect(parseMoney("140")).toBe("14000");
    expect(parseMoney(" 1,234.5 ")).toBe("123450");
    expect(parseMoney("0.07")).toBe("7");
    expect(parseMoney("0")).toBe("0");
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("12.345")).toBeNull();
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("ten")).toBeNull();
  });

  it("shows cents in the field and with the currency", () => {
    expect(moneyText("14000")).toBe("140.00");
    expect(moneyText("7")).toBe("0.07");
    expect(formatMoney("10888", "USD")).toBe("$108.88");
    expect(currencySymbol("USD")).toBe("$");
  });
});

describe("durations", () => {
  it("are hours and minutes", () => {
    expect(formatDuration(30)).toBe("30 min");
    expect(formatDuration(120)).toBe("2 h");
    expect(formatDuration(90)).toBe("1 h 30 min");
  });
});

describe("age", () => {
  it("is the largest whole unit", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(formatAge("2026-12-17T11:59:40Z", now)).toBe("now");
    expect(formatAge("2026-12-17T11:15:00Z", now)).toBe("45 min");
    expect(formatAge("2026-12-17T09:00:00Z", now)).toBe("3 h");
    expect(formatAge("2026-12-15T11:00:00Z", now)).toBe("2 d");
  });
});

describe("formatDate", () => {
  it("gives the day with its year in the time zone of the company", () => {
    expect(formatDate("2026-12-18T05:00:00Z", "America/Chicago")).toBe("December 17, 2026");
  });
});

describe("formatCalendarDay", () => {
  it("gives a day without a time, such as a hire date, as it is in any time zone (#258)", () => {
    expect(formatCalendarDay("2026-12-01")).toBe("Dec 1, 2026");
  });
});
