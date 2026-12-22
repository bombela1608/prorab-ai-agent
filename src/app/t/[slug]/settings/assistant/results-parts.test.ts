import { describe, expect, it } from "vitest";
import { resultsPeriod, solvedShare } from "./results-parts";

describe("the results of AI", () => {
  it("asks for the last 7 days up to now", () => {
    expect(resultsPeriod(Date.parse("2026-12-22T10:00:00Z"))).toEqual({ from: "2026-12-15T10:00:00.000Z", to: "2026-12-22T10:00:00.000Z" });
  });

  it("gives the share solved alone in whole percent, and none without conversations", () => {
    expect(solvedShare({ conversations: 3, solvedAlone: 2 })).toBe(67);
    expect(solvedShare({ conversations: 4, solvedAlone: 0 })).toBe(0);
    expect(solvedShare({ conversations: 0, solvedAlone: 0 })).toBeNull();
  });
});
