import { describe, expect, it } from "vitest";
import { slotEmployees, slotKey, slotPeople } from "./slot-picker";

// #27: a free time is known by its start, end and people. The API may offer one start twice, for other people (a team
// in the pilot, or another employee with their own travel time), and the list must keep both.

const slot = (startsAt: string, endsAt: string, ...ids: string[]) => ({ startsAt, endsAt, employees: ids.map((id) => ({ id })), team: [] as { id: string }[] });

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

// PILOT-F8.5 (#456): a free time for a team names all who come together and holds the visit for all of them.
describe("a free time for a team", () => {
  const ana = { id: "ana", fullName: "Ana Lee" };
  const ben = { id: "ben", fullName: "Ben Cho" };

  it("names the team, or those who can come alone, with the travel before", () => {
    expect(slotPeople({ employees: [], team: [ana, ben], travelMinutes: null })).toBe("Together: Ana Lee + Ben Cho");
    expect(slotPeople({ employees: [ana, ben], team: [], travelMinutes: 25 })).toBe("Ana Lee, Ben Cho · 25 min travel before");
  });

  it("is held for the whole team, else for the chosen person or the first", () => {
    expect(slotEmployees({ employees: [], team: [ana, ben] }, "")).toEqual(["ana", "ben"]);
    expect(slotEmployees({ employees: [ana, ben], team: [] }, "ben")).toEqual(["ben"]);
    expect(slotEmployees({ employees: [ana, ben], team: [] }, "")).toEqual(["ana"]);
  });

  it("differs from the same time for one person", () => {
    const at = "2026-12-18T19:30:00.000Z";
    expect(slotKey({ startsAt: at, endsAt: at, employees: [], team: [ana] })).not.toBe(slotKey({ startsAt: at, endsAt: at, employees: [ana], team: [] }));
  });
});
