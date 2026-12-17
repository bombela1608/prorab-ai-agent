import { describe, expect, it } from "vitest";
import { PRICING_EXAMPLES } from "../../../test/pricing-examples";
import { calculatePrice, normalQuantity, quantityProblem } from "./pricing";

describe("calculatePrice", () => {
  // MVP-B6, done when 1: the totals of the hand-calculated examples.
  it.each(PRICING_EXAMPLES)("gives the hand-calculated totals: $name", (example) => {
    const result = calculatePrice(
      example.lines.map((line) => ({ quantity: line.quantity, unitPrice: BigInt(line.unitPrice), discount: BigInt(line.discount ?? 0), taxRate: example.taxRate })),
    );
    expect(result.lines.map((line) => Number(line.total))).toEqual(example.lineTotals);
    expect({ subtotal: Number(result.subtotal), discount: Number(result.discount), tax: Number(result.tax), total: Number(result.total) }).toEqual({
      subtotal: example.subtotal,
      discount: example.discount,
      tax: example.tax,
      total: example.total,
    });
  });
});

describe("quantities", () => {
  it("are above zero with up to four decimals", () => {
    expect(quantityProblem("1")).toBeNull();
    expect(quantityProblem("0.0001")).toBeNull();
    expect(quantityProblem("0")).toBe("not_positive");
    expect(quantityProblem("1.23456")).toBe("invalid");
    expect(quantityProblem("-1")).toBe("invalid");
    expect(quantityProblem("12345678901")).toBe("invalid");
    expect(normalQuantity("1.5000")).toBe("1.5");
    expect(normalQuantity("2")).toBe("2");
  });
});
