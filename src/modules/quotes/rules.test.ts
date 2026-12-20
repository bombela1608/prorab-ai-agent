import { describe, expect, it } from "vitest";
import { QUOTE_LIMITS, withinLimit } from "./rules";

// PILOT-B4, the limits of the decided rules, without a database: amounts in cents.

const line = (listGross: number | null, charged: number) => ({ listGross: listGross === null ? null : BigInt(listGross), charged: BigInt(charged) });

describe("the limits of a quote", () => {
  it("lets operations give up to 10% below the price list on a line, and counts a lower unit price as a discount", () => {
    expect(withinLimit(QUOTE_LIMITS.operations, [line(10_000, 9_000)], BigInt(9_000))).toBe(true);
    // Done when 3: a unit price 11% below the list, without any discount.
    expect(withinLimit(QUOTE_LIMITS.operations, [line(10_000, 8_900)], BigInt(8_900))).toBe(false);
    expect(withinLimit(QUOTE_LIMITS.operations, [line(10_000, 10_000), line(5_000, 4_400)], BigInt(14_400))).toBe(false);
  });

  it("counts a line without a list price, and a price above the list, without discount", () => {
    expect(withinLimit(QUOTE_LIMITS.operations, [line(null, 100), line(10_000, 12_000)], BigInt(12_100))).toBe(true);
  });

  it("lets operations quote up to 10,000 in the currency of the company", () => {
    expect(withinLimit(QUOTE_LIMITS.operations, [line(1_000_000, 1_000_000)], BigInt(1_000_000))).toBe(true);
    expect(withinLimit(QUOTE_LIMITS.operations, [line(1_000_000, 1_000_000)], BigInt(1_000_001))).toBe(false);
  });

  it("gives owner and admin no limit, and every other role none at all", () => {
    for (const role of ["owner", "admin"]) expect(withinLimit(QUOTE_LIMITS[role], [line(10_000, 1)], BigInt(99_000_000))).toBe(true);
    for (const role of ["specialist", "finance", "unknown"]) expect(withinLimit(QUOTE_LIMITS[role], [line(10_000, 10_000)], BigInt(10_000))).toBe(false);
  });
});
