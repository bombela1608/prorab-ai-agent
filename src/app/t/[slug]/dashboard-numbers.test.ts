import { describe, expect, it } from "vitest";
import { trendOf } from "./dashboard-numbers";

// PILOT-F7.D2: the trend of a card always says its direction in words.

describe("the trend of a number", () => {
  it("says up, down or no change with the percent, and nothing without a base", () => {
    expect(trendOf("0.1250")).toEqual({ direction: "up", text: "Up 12.5% against the days before" });
    expect(trendOf("-0.5000")).toEqual({ direction: "down", text: "Down 50% against the days before" });
    expect(trendOf("0.0000")).toEqual({ direction: "same", text: "No change against the days before" });
    expect(trendOf(null)).toBeUndefined();
  });
});
