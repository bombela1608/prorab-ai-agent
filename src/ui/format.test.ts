import { describe, expect, it } from "vitest";
import { currencySymbol, formatDuration, formatMoney, moneyText, parseMoney } from "./format";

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
