import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F8.2: the mock of skills keeps the rules of PILOT-B6.1 that a person meets at the employee and the service.

async function run(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  // The endpoint puts the code of an AppError into extensions; executed directly, it is on the original error.
  const errors = result.errors?.map((error) => ({ message: error.message, code: (error.originalError as { code?: string } | undefined)?.code }));
  return JSON.parse(JSON.stringify({ data: result.data, errors }));
}

const SKILLS = "{ skills { id name } }";
const SAVE = "mutation($name: String!) { skillSave(name: $name) { skill { id name } errors { code reason field } } }";
const EMPLOYEES = "{ employees(first: 100) { nodes { id fullName skills { name } } } }";
const SET = "mutation($employeeId: ID!, $skillIds: [ID!]!) { employeeSkillsSet(employeeId: $employeeId, skillIds: $skillIds) { employee { skills { name } } errors { code } } }";
const SERVICES = "{ catalogItems(kind: SERVICE, first: 10) { nodes { id name place requirements { skill { name } quantity } } } }";
const SERVICE_SAVE =
  "mutation($id: ID, $requirements: [ServiceRequirementInput!]) { catalogItemSave(id: $id, input: { kind: SERVICE, name: \"Gas check\", unit: \"visit\", durationMinutes: 60, price: { amount: \"5000\", currency: \"USD\" }, place: LOCATION, requirements: $requirements }) { catalogItem { place requirements { skill { name } quantity } } errors { code reason field } } }";

const skillId = async (name: string) => ((await run(SKILLS)).data.skills as { id: string; name: string }[]).find((skill) => skill.name === name)!.id;

describe("skills mock", () => {
  beforeEach(() => resetMock());

  it("lists the skills by name, and who has them", async () => {
    expect((await run(SKILLS, {}, "Specialist")).data.skills.map((skill: { name: string }) => skill.name)).toEqual(["Electrical", "Gas fitting", "Heavy lifting", "Plumbing"]);
    const dina = (await run(EMPLOYEES)).data.employees.nodes.find((employee: { fullName: string }) => employee.fullName === "Dina Roy");
    expect(dina.skills).toEqual([{ name: "Gas fitting" }, { name: "Plumbing" }]);
    const services = (await run(SERVICES)).data.catalogItems.nodes;
    expect(services.find((service: { name: string }) => service.name === "AC repair").requirements).toEqual([
      { skill: { name: "Electrical" }, quantity: 1 },
      { skill: { name: "Heavy lifting" }, quantity: 1 },
    ]);
  });

  it("creates a skill once, whatever the case of its name", async () => {
    expect((await run(SAVE, { name: " Roofing " })).data.skillSave).toMatchObject({ skill: { name: "Roofing" }, errors: [] });
    expect((await run(SAVE, { name: "roofing" })).data.skillSave.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["name"] }]);
    expect((await run(SAVE, { name: " " })).data.skillSave.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["name"] }]);
    expect((await run(SAVE, { name: "Tiling" }, "HR")).errors[0].code).toBe("FORBIDDEN");
  });

  it("replaces the skills of an employee with the list", async () => {
    const ivan = (await run(EMPLOYEES)).data.employees.nodes.find((employee: { fullName: string }) => employee.fullName === "Ivan Petrov");
    const set = await run(SET, { employeeId: ivan.id, skillIds: [await skillId("Plumbing"), await skillId("Heavy lifting")] }, "HR");
    expect(set.data.employeeSkillsSet).toEqual({ employee: { skills: [{ name: "Heavy lifting" }, { name: "Plumbing" }] }, errors: [] });
    expect((await run(SET, { employeeId: ivan.id, skillIds: [] }, "Operations")).errors[0].code).toBe("FORBIDDEN");
  });

  it("saves the place and skills of a service, and refuses a skill twice or nobody", async () => {
    const gas = await skillId("Gas fitting");
    const saved = (await run(SERVICE_SAVE, { requirements: [{ skillId: gas, quantity: 2 }] })).data.catalogItemSave;
    expect(saved).toEqual({ catalogItem: { place: "LOCATION", requirements: [{ skill: { name: "Gas fitting" }, quantity: 2 }] }, errors: [] });
    const refused = (await run(SERVICE_SAVE, { requirements: [{ skillId: gas, quantity: 1 }, { skillId: gas, quantity: 0 }] })).data.catalogItemSave.errors;
    expect(refused).toEqual([
      { code: "VALIDATION", reason: "taken", field: ["input", "requirements", "1", "skillId"] },
      { code: "VALIDATION", reason: "not_positive", field: ["input", "requirements", "1", "quantity"] },
    ]);
  });
});
