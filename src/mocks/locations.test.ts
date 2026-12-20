import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/mock/session/route";
import type { GraphQLContext } from "@/platform/graphql/context";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addDays } from "@/ui/calendar-layout";
import { alphaLocationIdsOf, mockSession, mockSessionOf, mockStaffSchema, resetMock, storeOf } from "./api";
import { TENANTS } from "./fixtures";
import { MOCK_SESSION_COOKIE } from "./auth";
import { nextWeekday } from "./orders";

// #182: a member limited to locations reaches only the records there, as `scopeFilter` with `locationIds` on the server.

const ZONE = "America/Los_Angeles";

async function run<Data>(query: string, variables: Record<string, unknown>, locations: string[] | null) {
  const session = { ...mockSession("alpha", "Admin")!, locationIds: locations && alphaLocationIdsOf(locations) };
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session, idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

function nextDay() {
  const date = addDays(dateInZone(new Date(), ZONE), nextWeekday(dateInZone(new Date(), ZONE)));
  return { from: zonedToUtcOrThrow(date, "00:00", ZONE).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", ZONE).toISOString() };
}

const VISITS = "query($period: DateTimeRange!) { appointments(period: $period, first: 100) { nodes { id location { name } assignees { fullName } } } }";
type Visits = { appointments: { nodes: { id: string; location: { name: string }; assignees: { fullName: string }[] }[] } };

beforeEach(() => {
  resetMock();
  vi.stubEnv("MOCK_API", "1");
});

describe("a member limited to locations", () => {
  it("is named by the names of alpha's locations, ignoring case", () => {
    const [north, south] = storeOf(TENANTS[0].id).all("Location").sort((a, b) => String(a.name).localeCompare(String(b.name)));
    expect(alphaLocationIdsOf(["south"])).toEqual([south.id]);
    expect(alphaLocationIdsOf(["North", "SOUTH"])).toEqual([north.id, south.id]);
    expect(alphaLocationIdsOf(["Nowhere"])).toBeNull();
  });

  it("sees only the visits at their locations, and no other visit by its id", async () => {
    const period = nextDay();
    const all = await run<Visits>(VISITS, { period }, null);
    expect(new Set(all.appointments.nodes.map((visit) => visit.location.name))).toEqual(new Set(["North", "South"]));
    const south = await run<Visits>(VISITS, { period }, ["South"]);
    expect(south.appointments.nodes.map((visit) => `${visit.location.name} ${visit.assignees[0].fullName}`)).toEqual(["South Casey Diaz"]);

    const north = all.appointments.nodes.find((visit) => visit.location.name === "North")!;
    const one = await run<{ appointment: { id: string } | null }>("query($id: ID!) { appointment(id: $id) { id } }", { id: north.id }, ["South"]);
    expect(one.appointment).toBeNull();
    const moved = await run<{ appointmentCancel: { errors: { code: string }[] } }>(
      "mutation($id: ID!) { appointmentCancel(id: $id, reason: \"Rain\") { errors { code } } }",
      { id: north.id },
      ["South"],
    );
    expect(moved.appointmentCancel.errors.map((error) => error.code)).toEqual(["NOT_FOUND"]);
  });

  it("sees only the orders at their locations", async () => {
    const query = "query { orders(first: 100) { nodes { id location { name } } } }";
    type Orders = { orders: { nodes: { id: string; location: { name: string } }[] } };
    const all = await run<Orders>(query, {}, null);
    const south = await run<Orders>(query, {}, ["South"]);
    expect(south.orders.nodes.map((order) => order.location.name)).toEqual(["South"]);
    const northOrder = all.orders.nodes.find((order) => order.location.name === "North")!;
    expect((await run<{ order: unknown }>("query($id: ID!) { order(id: $id) { id } }", { id: northOrder.id }, ["South"])).order).toBeNull();
  });

  it("sees employees without a login, those of every location and those of their locations", async () => {
    const store = storeOf(TENANTS[0].id);
    const [north] = store.all("Location").filter((location) => location.name === "North");
    const limited = store.all("Employee").find((employee) => employee.membership)!;
    (limited.membership as { locations: unknown[] }).locations = [{ __ref: "Location", id: north.id }];
    const query = "query { employees(first: 100) { nodes { id } } }";
    type Employees = { employees: { nodes: { id: string }[] } };
    const everyone = (await run<Employees>(query, {}, null)).employees.nodes.map((employee) => employee.id);
    const atSouth = (await run<Employees>(query, {}, ["South"])).employees.nodes.map((employee) => employee.id);
    const atNorth = (await run<Employees>(query, {}, ["North"])).employees.nodes.map((employee) => employee.id);
    expect(everyone).toContain(limited.id);
    expect(atSouth).toEqual(everyone.filter((id) => id !== limited.id));
    expect(atNorth).toEqual(everyone);
  });

  it("sees the members of every location and of their own, and changes only those of their own", async () => {
    const store = storeOf(TENANTS[0].id);
    const at = (name: string) => [{ __ref: "Location", id: store.all("Location").find((location) => location.name === name)!.id }];
    const member = (fullName: string) => store.all("Employee").find((employee) => employee.fullName === fullName)!.membership as { id: string; locations: unknown[] };
    member("Dina Roy").locations = at("North");
    member("Lee Chan").locations = at("South");
    const query = "query { members(first: 100) { nodes { id name allowedEvents } } }";
    type Members = { members: { nodes: { id: string; name: string; allowedEvents: string[] }[] } };
    const everyone = (await run<Members>(query, {}, null)).members.nodes;
    const atSouth = (await run<Members>(query, {}, ["South"])).members.nodes;
    expect(everyone.find((node) => node.name === "Dina Roy")!.allowedEvents).not.toEqual([]);
    expect(atSouth.map((node) => node.name)).toEqual(everyone.map((node) => node.name).filter((name) => name !== "Dina Roy"));
    expect(atSouth.filter((node) => node.allowedEvents.length > 0).map((node) => node.name)).toEqual(["Lee Chan"]);
    const suspended = await run<{ memberSuspend: { errors: { code: string }[] } }>(
      "mutation($id: ID!) { memberSuspend(id: $id) { errors { code } } }",
      { id: member("Dina Roy").id },
      ["South"],
    );
    expect(suspended.memberSuspend.errors.map((error) => error.code)).toEqual(["NOT_FOUND"]);
  });

  it("is signed in by /mock/session with ?locations, and an unknown name is refused", async () => {
    const form = (fields: Record<string, string>) => {
      const body = new FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      return new Request("http://localhost/mock/session", { method: "POST", body });
    };
    const answer = await POST(form({ role: "Admin", next: "/t/alpha/calendar", locations: "South" }));
    expect(answer.status).toBe(303);
    const cookie = answer.headers.get("set-cookie")!.match(new RegExp(`${MOCK_SESSION_COOKIE}=([^;]+)`))![1];
    expect(mockSessionOf(cookie, "alpha")!.locationIds).toEqual(alphaLocationIdsOf(["South"]));
    const plain = await POST(form({ role: "Admin", next: "/t/alpha" }));
    expect(mockSessionOf(plain.headers.get("set-cookie")!.match(new RegExp(`${MOCK_SESSION_COOKIE}=([^;]+)`))![1], "alpha")!.locationIds).toBeNull();
    expect((await POST(form({ role: "Admin", locations: "Nowhere" }))).status).toBe(400);
  });
});
