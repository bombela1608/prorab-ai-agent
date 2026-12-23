import { describe, expect, it } from "vitest";
import type { Modifier } from "@dnd-kit/core";
import { landingTimes, lastByKey, nextInDirection, samePlace, snapToSteps } from "./calendar-drag";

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

describe("steps of a drag", () => {
  const snap = snapToSteps(() => 16);
  const moved = (y: number, type: string) => snap({ transform: { x: 0, y, scaleX: 1, scaleY: 1 }, activatorEvent: { type } as Event } as Parameters<Modifier>[0]).y;

  it("puts the pointer on whole steps", () => {
    expect(moved(23, "pointerdown")).toBe(16);
    expect(moved(25, "pointerdown")).toBe(32);
  });

  // #723: when the page cannot scroll a whole step, dnd-kit moves the visit by the rest; rounding it drew the visit off its time.
  it("leaves the keyboard as it moves, since its steps are whole with the scrolling", () => {
    expect(moved(24, "keydown")).toBe(24);
  });
});

describe("where a dragged visit lands", () => {
  const ZONE = "America/Los_Angeles";
  // Dec 14 22:00 to Dec 15 02:00 in Los Angeles.
  const late = { startsAt: "2026-12-15T06:00:00.000Z", endsAt: "2026-12-15T10:00:00.000Z" };

  it("stays where it is when a visit across midnight is dropped in place on its second day", () => {
    expect(landingTimes(late, "2026-12-15", "2026-12-15", 0, ZONE)).toEqual(late);
    expect(landingTimes(late, "2026-12-14", "2026-12-14", 0, ZONE)).toEqual(late);
  });

  it("moves by the days between the day it was picked up on and the day it is dropped on", () => {
    expect(landingTimes(late, "2026-12-15", "2026-12-16", 0, ZONE)).toEqual({ startsAt: "2026-12-16T06:00:00.000Z", endsAt: "2026-12-16T10:00:00.000Z" });
  });

  it("moves by whole steps of 15 minutes", () => {
    expect(landingTimes(late, "2026-12-14", "2026-12-14", 2, ZONE).startsAt).toBe("2026-12-15T06:30:00.000Z");
  });

  it("does not leave the shown day by its steps", () => {
    const morning = { startsAt: "2026-12-15T17:00:00.000Z", endsAt: "2026-12-15T18:00:00.000Z" }; // 09:00 to 10:00
    expect(landingTimes(morning, "2026-12-15", "2026-12-15", -100, ZONE).startsAt).toBe("2026-12-15T08:00:00.000Z");
    expect(landingTimes(morning, "2026-12-15", "2026-12-15", 100, ZONE).startsAt).toBe("2026-12-16T07:45:00.000Z");
    // One that starts the day before goes no further into that day, but can move later.
    expect(landingTimes(late, "2026-12-15", "2026-12-15", -1, ZONE).startsAt).toBe("2026-12-15T06:00:00.000Z");
    expect(landingTimes(late, "2026-12-15", "2026-12-15", 1, ZONE).startsAt).toBe("2026-12-15T06:15:00.000Z");
  });

  it("counts the same instant written another way as no change", () => {
    const move = { id: "v", fromResourceId: "e", toResourceId: "e", startsAt: "2026-12-15T06:00:00.000Z", endsAt: "2026-12-15T10:00:00.000Z" };
    expect(samePlace(move, { startsAt: "2026-12-15T06:00:00Z" })).toBe(true);
    expect(samePlace({ ...move, toResourceId: "f" }, { startsAt: "2026-12-15T06:00:00Z" })).toBe(false);
    expect(samePlace({ ...move, startsAt: "2026-12-15T06:15:00.000Z" }, { startsAt: "2026-12-15T06:00:00Z" })).toBe(false);
  });
});

describe("one landing per move", () => {
  // #196: onDragMove and the announcements of dnd-kit share the landing and its text of one move.
  it("computes once for the same key and again for a new one", () => {
    let computed = 0;
    const landed = lastByKey((over: string, steps: number) => `${over}|${steps}`, (over: string, steps: number) => {
      computed += 1;
      return `${over} +${steps}`;
    });
    expect(landed("a", 1)).toBe("a +1");
    expect(landed("a", 1)).toBe("a +1");
    expect(computed).toBe(1);
    expect(landed("a", 2)).toBe("a +2");
    expect(landed("b", 2)).toBe("b +2");
    expect(computed).toBe(3);
  });
});
