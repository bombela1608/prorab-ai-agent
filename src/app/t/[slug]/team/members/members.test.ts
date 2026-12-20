import { describe, expect, it } from "vitest";
import { allChoices, invitable, roleValues } from "./members-shared";

// #159: the members page and the employees page agree on who can be invited, and Change role sends no archived location.

const locations = {
  nodes: [
    { id: "north", name: "North", archivedAt: null },
    { id: "south", name: "South", archivedAt: null },
    { id: "old", name: "Old yard", archivedAt: "2026-11-01T00:00:00.000Z" },
  ],
};

describe("the members page", () => {
  it("ticks only the open locations of a member in Change role", () => {
    const member = { role: { id: "r1", key: "admin", name: "Admin" }, locations: [{ id: "south", name: "South" }, { id: "old", name: "Old yard" }] };
    expect(roleValues(member, { locations })).toEqual({ roleId: "r1", locations: { south: true } });
  });

  it("invites an employee without a login or with a removed one", () => {
    expect(invitable({ membership: null })).toBe(true);
    expect(invitable({ membership: { status: "REMOVED" } })).toBe(true);
    expect(invitable({ membership: { status: "INVITED" } })).toBe(false);
    expect(invitable({ membership: { status: "ACTIVE" } })).toBe(false);
  });
});

describe("the choices of the members page", () => {
  it("loads every active member and every employee, past the first 100", async () => {
    const PAGE = 100;
    const member = (index: number) => ({ id: `m${index}` }) as never;
    const employee = (index: number) => ({ id: `e${index}`, fullName: `E ${index}`, membership: null });
    const page = <T,>(make: (index: number) => T, total: number, after: string | null | undefined) => {
      const start = after ? Number(after) : 0;
      const nodes = Array.from({ length: Math.min(PAGE, total - start) }, (_, offset) => make(start + offset));
      return { nodes, pageInfo: { hasNextPage: start + PAGE < total, endCursor: String(start + nodes.length) } };
    };
    const calls: unknown[] = [];
    const choices = await allChoices(
      async () => ({ tenant: { timeZone: "UTC" }, roles: [], locations, active: page(member, 120, null), employees: page(employee, 250, null) }) as never,
      async (variables) => {
        calls.push(variables);
        return {
          active: variables.active ? page(member, 120, variables.activeAfter) : undefined,
          employees: variables.employees ? page(employee, 250, variables.employeesAfter) : undefined,
        } as never;
      },
    );
    expect(choices.active.nodes).toHaveLength(120);
    expect(choices.employees.nodes.map((entry) => entry.id).at(-1)).toBe("e249");
    expect(calls).toEqual([
      { activeAfter: "100", employeesAfter: "100", active: true, employees: true },
      { activeAfter: "120", employeesAfter: "200", active: false, employees: true },
    ]);
  });
});
