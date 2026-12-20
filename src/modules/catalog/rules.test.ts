import { describe, expect, it } from "vitest";
import { durationProblem, percentToRate, SERVICE_DURATION_MAX_MINUTES, ratesByDay, rateToPercent, taxOn, taxPercentProblem } from "./rules";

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

describe("tax rates by day", () => {
  const rate = (validFrom: string) => ({ validFrom });

  it("splits the started rates from the ones that start later", () => {
    const rates = [rate("2026-01-01"), rate("2027-03-01"), rate("2026-06-01"), rate("2027-01-01")];
    expect(ratesByDay(rates, "2026-12-19")).toEqual({
      current: rate("2026-06-01"),
      upcoming: [rate("2027-01-01"), rate("2027-03-01")],
      earlier: [rate("2026-01-01")],
    });
  });

  // #167: a rate that has not started is not the current one, and is not an earlier rate.
  it("has no current rate before the first one starts", () => {
    expect(ratesByDay([rate("2027-01-01")], "2026-12-19")).toEqual({ current: null, upcoming: [rate("2027-01-01")], earlier: [] });
  });

  it("counts a rate that starts today as current", () => {
    expect(ratesByDay([rate("2026-12-19"), rate("2026-01-01")], "2026-12-19")).toEqual({ current: rate("2026-12-19"), upcoming: [], earlier: [rate("2026-01-01")] });
  });
});

describe("duration of a service", () => {
  it("is one minute to a week", () => {
    expect(durationProblem(null)).toBe("required");
    expect(durationProblem(0)).toBe("too_short");
    expect(durationProblem(1)).toBeNull();
    expect(durationProblem(SERVICE_DURATION_MAX_MINUTES)).toBeNull();
    // #167: 99,999,999 hours passed the form and failed the request.
    expect(durationProblem(SERVICE_DURATION_MAX_MINUTES + 1)).toBe("too_long");
    expect(durationProblem(99_999_999 * 60)).toBe("too_long");
  });
});
