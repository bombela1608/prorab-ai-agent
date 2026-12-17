import { describe, expect, it } from "vitest";
import { nextInDirection } from "./calendar-drag";

const rect = (left: number, top: number, width = 100, height = 100) => ({ left, top, width, height, right: left + width, bottom: top + height });

describe("calendar keyboard moves", () => {
  // Three columns side by side, and a row below them, as in the week view.
  const cells = [rect(0, 0), rect(100, 0), rect(200, 0), rect(0, 100), rect(100, 100)];

  it("goes to the next cell in the direction of the arrow", () => {
    expect(nextInDirection(rect(110, 10, 80, 20), cells, "ArrowRight")).toEqual(cells[2]);
    expect(nextInDirection(rect(110, 10, 80, 20), cells, "ArrowLeft")).toEqual(cells[0]);
    expect(nextInDirection(rect(110, 10, 80, 20), cells, "ArrowDown")).toEqual(cells[4]);
    expect(nextInDirection(rect(110, 110, 80, 20), cells, "ArrowUp")).toEqual(cells[1]);
  });

  it("stays at the edge", () => {
    expect(nextInDirection(rect(210, 10, 80, 20), cells, "ArrowRight")).toBeNull();
    expect(nextInDirection(rect(10, 10, 80, 20), cells, "ArrowUp")).toBeNull();
  });
});
