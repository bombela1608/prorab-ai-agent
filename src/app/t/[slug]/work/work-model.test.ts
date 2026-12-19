import { describe, expect, it } from "vitest";
import { extrasOpen, groupVisits, isMine, mapsHref, visitCount, nextStep, otherSteps, phoneHref, placeOf, type WorkVisit } from "./work-model";

const ZONE = "America/Chicago";

function visit(fields: Partial<WorkVisit> = {}): WorkVisit {
  return {
    __typename: "Appointment",
    id: "v1",
    status: "SCHEDULED",
    kind: "ON_SITE",
    allowedEvents: ["departed", "arrived", "started", "customer_absent", "cancelled"],
    startsAt: "2026-12-17T16:00:00Z",
    endsAt: "2026-12-17T17:00:00Z",
    order: null,
    address: { label: null, accessNotes: "Gate 4411", address: { line1: "12 Pine St", line2: "Apt 4", city: "Seattle", region: "WA", postalCode: "98101" } },
    location: { id: "l1", name: "Main", address: { line1: "1 Main St", line2: null, city: "Seattle", region: "WA", postalCode: "98101" } },
    assignees: [{ id: "e1", fullName: "Dina Roy" }],
    ...fields,
  } as WorkVisit;
}

describe("the steps of a visit", () => {
  it("offer the next one on the way, and the others in the menu", () => {
    expect(nextStep(visit())).toBe("departed");
    expect(otherSteps(visit())).toEqual(["arrived", "started", "customer_absent"]);
    expect(nextStep(visit({ status: "EN_ROUTE", allowedEvents: ["arrived", "started", "customer_absent"] }))).toBe("arrived");
    expect(nextStep(visit({ status: "IN_PROGRESS", allowedEvents: ["finished", "return_needed"] }))).toBe("finished");
    expect(otherSteps(visit({ status: "IN_PROGRESS", allowedEvents: ["finished", "return_needed"] }))).toEqual(["return_needed"]);
  });

  it("start with Start at the location", () => {
    expect(nextStep(visit({ kind: "ON_PREMISES" }))).toBe("started");
    expect(otherSteps(visit({ kind: "ON_PREMISES" }))).toEqual(["departed", "arrived", "customer_absent"]);
  });

  it("end when nothing is allowed", () => {
    expect(nextStep(visit({ status: "COMPLETED", allowedEvents: [] }))).toBeNull();
    expect(otherSteps(visit({ status: "COMPLETED", allowedEvents: [] }))).toEqual([]);
  });
});

describe("the list", () => {
  it("groups open visits by day in the time zone, and lists finished ones below, newest first", () => {
    const late = visit({ id: "late", startsAt: "2026-12-18T05:30:00Z" });
    const morning = visit({ id: "morning", startsAt: "2026-12-17T15:00:00Z" });
    const done = visit({ id: "done", status: "COMPLETED", startsAt: "2026-12-17T14:00:00Z" });
    const absent = visit({ id: "absent", status: "NO_SHOW", startsAt: "2026-12-17T14:30:00Z" });
    const held = visit({ id: "held", status: "HELD" });
    const { days, over } = groupVisits([late, done, morning, held, absent], ZONE);
    // 05:30 UTC on the 18th is 23:30 on the 17th in Chicago.
    expect(days).toEqual([{ date: "2026-12-17", visits: [morning, late] }]);
    expect(over.map((entry) => entry.id)).toEqual(["absent", "done"]);
  });
});

describe("links", () => {
  it("open the address in maps and call the main phone", () => {
    expect(mapsHref(placeOf(visit())!)).toBe("https://www.google.com/maps/search/?api=1&query=12%20Pine%20St%2C%20Apt%204%2C%20Seattle%2C%20WA%2098101");
    const contacts = [
      { kind: "EMAIL", value: "a@b.example", isPrimary: true },
      { kind: "PHONE", value: "+1 (206) 555-0100", isPrimary: false },
      { kind: "PHONE", value: "+1 206 555 0199", isPrimary: true },
    ];
    const order = { id: "o1", number: "SO-1", balance: { amount: "0", currency: "USD" }, customer: { id: "c1", displayName: "Maria", contacts }, lines: [] };
    expect(phoneHref(visit({ order } as Partial<WorkVisit>))).toBe("tel:+12065550199");
    expect(phoneHref(visit())).toBeNull();
  });

  it("use the location for a visit there", () => {
    expect(placeOf(visit({ address: null }))?.line1).toBe("1 Main St");
  });
});

describe("a visit", () => {
  it("is mine while I am one of its employees", () => {
    expect(isMine(visit(), "e1")).toBe(true);
    expect(isMine(visit(), "e2")).toBe(false);
    expect(isMine(visit(), null)).toBe(false);
  });
});

describe("photos, notes and payments", () => {
  const order = { id: "o1", number: "SO-1", balance: { amount: "0", currency: "USD" }, customer: { id: "c1", displayName: "Maria", contacts: [] }, lines: [] };
  const started = visit({ order, status: "IN_PROGRESS" } as Partial<WorkVisit>);

  it("can be added from the start of the visit until the end of its day", () => {
    expect(extrasOpen(visit({ order } as Partial<WorkVisit>), ZONE, new Date("2026-12-17T16:30:00Z"))).toBe(false);
    expect(extrasOpen(started, ZONE, new Date("2026-12-17T16:30:00Z"))).toBe(true);
    expect(extrasOpen({ ...started, status: "COMPLETED" }, ZONE, new Date("2026-12-18T05:59:00Z"))).toBe(true);
    // 06:00 UTC on the 18th is midnight in Chicago: the day of the visit is over.
    expect(extrasOpen({ ...started, status: "COMPLETED" }, ZONE, new Date("2026-12-18T06:00:00Z"))).toBe(false);
    expect(extrasOpen({ ...started, order: null }, ZONE, new Date("2026-12-17T16:30:00Z"))).toBe(false);
  });
});

// #274: the heading of a day says "1 visit", not "1 visits".
describe("visitCount", () => {
  it("follows its number", () => {
    expect(visitCount(0)).toBe("0 visits");
    expect(visitCount(1)).toBe("1 visit");
    expect(visitCount(2)).toBe("2 visits");
  });
});
