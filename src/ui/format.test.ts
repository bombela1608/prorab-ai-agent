import { describe, expect, it, vi } from "vitest";
import { currencySymbol, formatAddress, formatAge, formatCalendarDate, formatDate, formatDay, formatDuration, formatMoment, formatMoney, formatPhone, contactText, moneyText, parseMoney } from "./format";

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

describe("calendar days", () => {
  it("shows a day without a time as words, the same day in every zone", () => {
    expect(formatCalendarDate("2026-12-19")).toBe("December 19, 2026");
    expect(formatCalendarDate("2026-01-01")).toBe("January 1, 2026");
    // A hire date (#258), also when it comes with a time.
    expect(formatCalendarDate("2026-12-01T00:00:00.000Z")).toBe("December 1, 2026");
  });
});

describe("addresses", () => {
  it("keeps the state and the ZIP code", () => {
    expect(formatAddress({ line1: "12 Pine St", line2: "Apt 4", city: "Seattle", region: "WA", postalCode: "98101" })).toBe("12 Pine St, Apt 4, Seattle, WA 98101");
    expect(formatAddress({ line1: "12 Pine St", city: "Seattle" })).toBe("12 Pine St, Seattle");
  });
});

describe("phones (#240)", () => {
  it("shows a US number in the national form, however it was typed", () => {
    expect(formatPhone("+12065550100")).toBe("(206) 555-0100");
    expect(formatPhone("2065550100")).toBe("(206) 555-0100");
    expect(formatPhone("206.555.0100")).toBe("(206) 555-0100");
  });

  it("shows a number of another country in the international form", () => {
    expect(formatPhone("+442071838750")).toBe("+44 20 7183 8750");
  });

  it("shows what it cannot read as it was typed", () => {
    expect(formatPhone("ext 12")).toBe("ext 12");
  });

  it("formats only the phones among contacts", () => {
    expect(contactText({ kind: "PHONE", value: "+12065550100" })).toBe("(206) 555-0100");
    expect(contactText({ kind: "EMAIL", value: "a@example.com" })).toBe("a@example.com");
  });
});

const JUNE_2026 = Date.parse("2026-06-19T12:00:00Z");
const DECEMBER_2026 = Date.parse("2026-12-19T20:00:00Z");

describe("dates of another year (MVP walk)", () => {
  it("leave the year out only in the current year of the zone", () => {
    expect(formatDay("2026-11-28T18:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("November 28");
    expect(formatDay("2027-01-08T18:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("January 8, 2027");
    expect(formatDay("2025-12-30T18:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("December 30, 2025");
    expect(formatMoment("2026-12-21T17:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("Dec 21, 09:00");
    expect(formatMoment("2027-01-08T18:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("Jan 8, 2027, 10:00");
  });

  it("count the year in the zone of the company, not in UTC", () => {
    // 2027-01-01 04:00 UTC is still December 31 in Los Angeles.
    expect(formatDay("2027-01-01T04:00:00Z", "America/Los_Angeles", "en-US", DECEMBER_2026)).toBe("December 31");
  });
});

describe("date formatters (#156)", () => {
  it("are made once per language, zone and form, not once per cell", () => {
    const made = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const days = Array.from({ length: 20 }, (_, index) => formatDay(`2026-06-${String(index + 1).padStart(2, "0")}T18:00:00Z`, "Pacific/Auckland", "en-US", JUNE_2026));
      for (let index = 0; index < 20; index += 1) formatDate("2026-06-19T18:00:00Z", "Pacific/Auckland");
      expect(days[0]).toBe("June 2");
      // The day, the date, and the year that tells whether the day may leave its year out.
      expect(made.mock.calls.length).toBeLessThanOrEqual(3);
    } finally {
      made.mockRestore();
    }
  });
});
