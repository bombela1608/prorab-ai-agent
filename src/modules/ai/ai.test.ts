import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { INSTRUCTIONS_MAX } from "./rules";

// PILOT-B3.2 (#438), the settings of the AI agent, through the staff endpoint as /settings/assistant uses them.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const AGENT = "id name audience enabled tone operatingHours instructions allowedTools handoffThreshold dailyCostLimit { amount } version";
const AGENTS = `{ aiAgents { ${AGENT} } }`;
const SAVE = `mutation($id: ID!, $input: AiAgentInput!, $version: Int) { aiAgentSave(id: $id, input: $input, version: $version) { aiAgent { ${AGENT} } errors { code reason field } } }`;
const OWN_HOURS = {
  mode: "own",
  hours: { weekly: { mon: [{ from: "08:00", to: "20:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [] },
};

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);
const agent = async () => (await run(AGENTS)).data!.aiAgents[0];

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ada Agent");
  specialist = await createLogin(owner, "Sam Special");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, specialist, "specialist");
});

describe("a new company", () => {
  it("has one agent for its customers, switched off, answering always once it is on", async () => {
    const answer = await run(AGENTS);
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.aiAgents).toEqual([
      {
        id: expect.any(String),
        name: "Assistant",
        audience: "CUSTOMER",
        enabled: false,
        tone: "friendly",
        operatingHours: { mode: "always" },
        instructions: null,
        allowedTools: [],
        handoffThreshold: 0.7,
        dailyCostLimit: null,
        version: 1,
      },
    ]);
  });
});

describe("aiAgentSave", () => {
  it("changes only the fields given and raises the version", async () => {
    const before = await agent();
    const saved = await run(SAVE, { id: before.id, version: before.version, input: { enabled: true, tone: "Formal", operatingHours: OWN_HOURS, instructions: "  Say hello in Spanish too.  " } });
    expect(saved.data!.aiAgentSave.errors).toEqual([]);
    expect(saved.data!.aiAgentSave.aiAgent).toMatchObject({ name: "Assistant", enabled: true, tone: "formal", operatingHours: OWN_HOURS, instructions: "Say hello in Spanish too.", version: before.version + 1 });

    const off = await run(SAVE, { id: before.id, input: { enabled: false, instructions: "" } });
    expect(off.data!.aiAgentSave.aiAgent).toMatchObject({ enabled: false, tone: "formal", operatingHours: OWN_HOURS, instructions: null });
  });

  it("refuses a wrong value with the field and saves nothing", async () => {
    const before = await agent();
    const refused = await run(SAVE, {
      id: before.id,
      input: { name: "  ", tone: "funny", operatingHours: { mode: "sometimes" }, instructions: "x".repeat(INSTRUCTIONS_MAX + 1), enabled: true },
    });
    expect(refused.data!.aiAgentSave.errors).toEqual([
      { code: "VALIDATION", reason: "required", field: ["input", "name"] },
      { code: "VALIDATION", reason: "invalid", field: ["input", "tone"] },
      { code: "VALIDATION", reason: "invalid", field: ["input", "operatingHours"] },
      { code: "VALIDATION", reason: "too_long", field: ["input", "instructions"] },
    ]);
    expect(await agent()).toEqual(before);

    const overlap = { mode: "own", hours: { ...OWN_HOURS.hours, weekly: { ...OWN_HOURS.hours.weekly, tue: [{ from: "09:00", to: "12:00" }, { from: "11:00", to: "13:00" }] } } };
    const hours = await run(SAVE, { id: before.id, input: { operatingHours: overlap } });
    expect(hours.data!.aiAgentSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "operatingHours"] }]);
  });

  it("refuses an old version with the agent as it is now", async () => {
    const before = await agent();
    const old = await run(SAVE, { id: before.id, version: before.version - 1, input: { name: "Late" } });
    expect(old.data!.aiAgentSave).toEqual({ aiAgent: before, errors: [{ code: "CONFLICT", reason: "version_old", field: null }] });
  });

  it("is not open to a specialist", async () => {
    const before = await agent();
    expect((await run(AGENTS, {}, specialist)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
    expect((await run(SAVE, { id: before.id, input: { enabled: true } }, specialist)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });
});
