import { describe, expect, it } from "vitest";
import { slotKey } from "./slot-picker";

// #27: a free time is known by its start, end and people. The API may offer one start twice, for other people (a team
// in the pilot, or another employee with their own travel time), and the list must keep both.

const slot = (startsAt: string, endsAt: string, ...ids: string[]) => ({ startsAt, endsAt, employees: ids.map((id) => ({ id })) });

describe("the key of a free time", () => {
  it("differs for the same start with other people or another end", () => {
    const at = "2026-12-18T19:30:00.000Z";
    const keys = [slot(at, "2026-12-18T20:30:00.000Z", "ana"), slot(at, "2026-12-18T20:30:00.000Z", "ben"), slot(at, "2026-12-18T21:00:00.000Z", "ana")].map(slotKey);
    expect(new Set(keys).size).toBe(3);
  });

  it("is the same for the same time and people in any order", () => {
    const at = "2026-12-18T19:30:00.000Z";
    expect(slotKey(slot(at, "2026-12-18T20:30:00.000Z", "ana", "ben"))).toBe(slotKey(slot(at, "2026-12-18T20:30:00.000Z", "ben", "ana")));
  });
});
