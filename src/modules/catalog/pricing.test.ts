import { describe, expect, it } from "vitest";
import { PRICING_EXAMPLES } from "../../../test/pricing-examples";
import { calculatePrice, lineTotals, normalQuantity, quantityProblem } from "./pricing";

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

// #369 review: the discounts and the tax of each rate that an invoice shows come from its stored lines (lineTotals).
// They must add up to what calculatePrice gave when the lines were saved, or the page and the PDF disagree with the
// stored tax and total.
describe("lineTotals", () => {
  /** Lines with several rates, discounts, fractional quantities and taxes that fall on half a cent. */
  const CASES: { name: string; lines: { quantity: string; unitPrice: bigint; discount: bigint; taxRate: string }[] }[] = [
    {
      name: "three rates and a zero rate",
      lines: [
        { quantity: "2", unitPrice: BigInt(2_500), discount: BigInt(500), taxRate: "0.1" },
        { quantity: "1", unitPrice: BigInt(10_000), discount: BigInt(0), taxRate: "0.05" },
        { quantity: "1.5", unitPrice: BigInt(3_333), discount: BigInt(1), taxRate: "0.08875" },
        { quantity: "1", unitPrice: BigInt(999), discount: BigInt(0), taxRate: "0" },
      ],
    },
    {
      // 400 × 8.875 % = 35.5 cents and 200 × 2.5 % = 5 cents: each line rounds half up on its own.
      name: "taxes on half a cent, per line",
      lines: [
        { quantity: "1", unitPrice: BigInt(400), discount: BigInt(0), taxRate: "0.08875" },
        { quantity: "1", unitPrice: BigInt(400), discount: BigInt(0), taxRate: "0.08875" },
        { quantity: "1", unitPrice: BigInt(220), discount: BigInt(20), taxRate: "0.025" },
        { quantity: "0.3333", unitPrice: BigInt(1_000), discount: BigInt(0), taxRate: "0.025" },
      ],
    },
    {
      name: "one rate written two ways, as Decimal and as typed",
      lines: [
        { quantity: "3", unitPrice: BigInt(1_234), discount: BigInt(234), taxRate: "0.088750" },
        { quantity: "1", unitPrice: BigInt(5_678), discount: BigInt(0), taxRate: "0.08875" },
      ],
    },
  ];

  for (const { name, lines } of CASES) {
    it(`add up to calculatePrice: ${name}`, () => {
      const priced = calculatePrice(lines);
      const stored = priced.lines.map((line) => ({ total: line.total, discount: line.discount, taxRate: line.taxRate }));
      const totals = lineTotals(stored);
      expect(totals.discount).toBe(priced.discount);
      expect(totals.taxes.reduce((sum, entry) => sum + entry.tax, BigInt(0))).toBe(priced.tax);
      // Each rate holds the tax of its own lines, and rates do not repeat.
      const rates = totals.taxes.map((entry) => entry.rate);
      expect(new Set(rates).size).toBe(rates.length);
      for (const entry of totals.taxes) {
        const own = priced.lines.filter((line) => Number(line.taxRate) === Number(entry.rate));
        expect(entry.tax).toBe(own.reduce((sum, line) => sum + line.tax, BigInt(0)));
      }
    });
  }

  it("list the rates highest first and leave out a rate of zero", () => {
    const totals = lineTotals(calculatePrice(CASES[0].lines).lines);
    expect(totals.taxes.map((entry) => entry.rate)).toEqual(["0.1", "0.08875", "0.05"]);
  });
});
