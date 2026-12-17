import { describe, expect, it } from "vitest";
import { percentToRate, rateToPercent, taxOn, taxPercentProblem } from "./rules";

describe("tax rate in percent", () => {
  it("takes up to 4 decimals below 100", () => {
    expect(taxPercentProblem("8.875")).toBeNull();
    expect(taxPercentProblem("0")).toBeNull();
    expect(taxPercentProblem("7.2525")).toBeNull();
    expect(taxPercentProblem("")).toBe("required");
    expect(taxPercentProblem("8,875")).toBe("invalid");
    expect(taxPercentProblem("-1")).toBe("invalid");
    expect(taxPercentProblem("8.87501")).toBe("too_many_decimals");
    expect(taxPercentProblem("100")).toBe("too_high");
  });

  it("is stored as an exact fraction and read back", () => {
    expect(percentToRate("8.875")).toBe("0.08875");
    expect(percentToRate("0")).toBe("0");
    expect(percentToRate("12")).toBe("0.12");
    expect(percentToRate("0.0001")).toBe("0.000001");
    expect(rateToPercent("0.08875")).toBe("8.875");
    expect(rateToPercent("0")).toBe("0");
    expect(rateToPercent("0.12")).toBe("12");
  });

  it("gives the tax of the example, rounded half up to the cent", () => {
    expect(taxOn(BigInt(10000), "0.08875")).toBe(BigInt(888));
    expect(taxOn(BigInt(10000), "0")).toBe(BigInt(0));
    expect(taxOn(BigInt(14000), "0.0725")).toBe(BigInt(1015));
  });
});
