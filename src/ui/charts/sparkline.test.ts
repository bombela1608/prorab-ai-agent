import { describe, expect, it } from "vitest";
import { sparklinePoints } from "./sparkline";

describe("the points of a sparkline", () => {
  it("puts the lowest value at the bottom, the highest at the top, and the values evenly from left to right", () => {
    const points = sparklinePoints([2, 6, 4]);
    expect(points.map(([x]) => x)).toEqual([3, 48, 93]);
    expect(points[0][1]).toBe(25);
    expect(points[1][1]).toBe(3);
    expect(points[2][1]).toBe(14);
  });

  it("draws equal values as a line in the middle", () => {
    expect(sparklinePoints([5, 5, 5]).map(([, y]) => y)).toEqual([14, 14, 14]);
  });
});
