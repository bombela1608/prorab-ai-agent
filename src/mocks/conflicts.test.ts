import { beforeEach, describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { zonedToUtcOrThrow } from "@/platform/time/zones";
import { resetMock, storeOf } from "./api";
import { mockTenants } from "./auth";
import { visitFit } from "./conflicts";
import type { MockRecord, Store } from "./store";

// PILOT-F8.4 (#455): the mock marks visits that no longer fit, with the rules of visitFits on the server. The visits are
// on a Wednesday in March 2027 at North (08:00 to 18:00), far from the visits and shifts of the seed.

const DAY = "2027-03-03";
const NORTH = "01960000-0000-7000-8000-0000000f0001";
const ref = (type: string, id: string) => ({ __ref: type, id });

let store: Store;
const person = (name: string) => store.all("Employee").find((employee) => employee.fullName === name)!;
const service = (name: string) => store.all("CatalogItem").find((item) => item.name === name)!;
const time = (clock: string) => zonedToUtcOrThrow(DAY, clock, "America/Los_Angeles").toISOString();

function visit(fields: { from: string; to: string; people: string[]; address?: string; service?: string; status?: string }): MockRecord {
  const order = fields.service ? store.put({ __typename: "SalesOrder", id: newId(), lines: [{ catalogItem: ref("CatalogItem", service(fields.service).id) }] }) : null;
  return store.put({
    __typename: "Appointment",
    id: newId(),
    kind: "ON_SITE",
    status: fields.status ?? "SCHEDULED",
    startsAt: time(fields.from),
    endsAt: time(fields.to),
    holdExpiresAt: null,
    address: ref("CustomerAddress", fields.address ?? "a1"),
    location: ref("Location", NORTH),
    order: order ? ref("SalesOrder", order.id) : null,
    assignees: fields.people.map((name) => ref("Employee", person(name).id)),
  });
}

describe("visits that no longer fit, in the mock", () => {
  beforeEach(() => {
    resetMock();
    store = storeOf(mockTenants().find((tenant) => tenant.slug === "alpha")!.id);
  });

  it("marks a missing skill, and a team that has it fits", () => {
    expect(visitFit(store, visit({ from: "10:00", to: "11:00", people: ["Ivan Petrov"], service: "AC repair" })).conflicts).toEqual(["skill_missing"]);
    expect(visitFit(store, visit({ from: "13:00", to: "14:00", people: ["Ivan Petrov", "Lee Chan"], service: "AC repair", address: "a2" })).conflicts).toEqual([]);
  });

  it("marks too little time to travel on both visits, and gives the minutes to the next place", () => {
    const first = visit({ from: "10:00", to: "11:00", people: ["Dina Roy"], address: "a1" });
    const second = visit({ from: "11:10", to: "12:00", people: ["Dina Roy"], address: "a2" });
    const third = visit({ from: "12:00", to: "13:00", people: ["Dina Roy"], address: "a2" });
    expect(visitFit(store, first)).toEqual({ conflicts: ["travel_time"], travelMinutesAfter: 30 });
    expect(visitFit(store, second)).toEqual({ conflicts: ["travel_time"], travelMinutesAfter: 0 });
    expect(visitFit(store, third)).toEqual({ conflicts: [], travelMinutesAfter: null });
  });

  it("marks time outside working hours and time off, and judges only planned visits", () => {
    expect(visitFit(store, visit({ from: "07:00", to: "08:30", people: ["Dina Roy"] })).conflicts).toEqual(["outside_hours"]);
    store.put({ __typename: "TimeOff", id: newId(), employee: ref("Employee", person("Dina Roy").id), kind: "other", startsAt: time("15:00"), endsAt: time("18:00") });
    expect(visitFit(store, visit({ from: "16:00", to: "17:00", people: ["Dina Roy"], address: "a3" })).conflicts).toEqual(["time_off"]);
    expect(visitFit(store, visit({ from: "17:00", to: "19:00", people: ["Lee Chan"], status: "IN_PROGRESS" })).conflicts).toEqual([]);
    expect(visitFit(store, visit({ from: "17:00", to: "19:00", people: ["Lee Chan"], status: "CANCELLED" }))).toEqual({ conflicts: [], travelMinutesAfter: null });
  });
});
