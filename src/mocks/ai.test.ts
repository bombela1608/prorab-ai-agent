import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// The mock of the AI agent (PILOT-B3.2, #438) that /settings/assistant of PILOT-F3 runs against.

async function run(query: string, variables: Record<string, unknown> = {}, role: "Owner" | "Specialist" = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  return JSON.parse(JSON.stringify(result)) as { data?: Record<string, never>; errors?: { message: string; extensions?: { code?: string } }[] };
}

const AGENTS = "{ aiAgents { id name audience enabled tone operatingHours instructions version } }";
const SAVE = "mutation($id: ID!, $input: AiAgentInput!, $version: Int) { aiAgentSave(id: $id, input: $input, version: $version) { aiAgent { enabled tone operatingHours instructions version } errors { code reason field } } }";
type Agent = { id: string; version: number };
const agent = async () => ((await run(AGENTS)).data!.aiAgents as Agent[])[0];

beforeEach(() => resetMock());

describe("the mock of the AI agent", () => {
  it("has one agent for the customers, switched off, as the server makes it", async () => {
    expect((await run(AGENTS)).data!.aiAgents).toEqual([
      { id: expect.any(String), name: "Assistant", audience: "CUSTOMER", enabled: false, tone: "friendly", operatingHours: { mode: "always" }, instructions: null, version: 1 },
    ]);
  });

  it("saves with the rules of the server", async () => {
    const { id, version } = await agent();
    const saved = await run(SAVE, { id, version, input: { enabled: true, tone: "formal", operatingHours: { mode: "open" }, instructions: "Be brief." } });
    expect(saved.data!.aiAgentSave).toEqual({ aiAgent: { enabled: true, tone: "formal", operatingHours: { mode: "open" }, instructions: "Be brief.", version: 2 }, errors: [] });
    const wrong = await run(SAVE, { id, input: { tone: "funny" } });
    expect(wrong.data!.aiAgentSave).toEqual({ aiAgent: null, errors: [{ code: "VALIDATION", reason: "invalid", field: ["input", "tone"] }] });
    const old = await run(SAVE, { id, version: 1, input: { enabled: false } });
    expect((old.data!.aiAgentSave as { errors: unknown[] }).errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
  });

  it("is not open to a specialist", async () => {
    expect((await run(AGENTS, {}, "Specialist")).errors?.[0].message).toBe("The permission ai.read is missing.");
  });

  it("answers aiResults by day, with the cost only for billing.read (PILOT-F7.D20)", async () => {
    const RESULTS = "query($period: DateTimeRange!) { aiResults(period: $period) { conversations solvedAlone handedOver bookings days { date } costToday { spent limit } } }";
    const period = { from: "2026-12-16T06:00:00.000Z", to: "2026-12-23T06:00:00.000Z" };
    const results = (await run(RESULTS, { period })).data!.aiResults as { conversations: number; solvedAlone: number; handedOver: number; days: { date: string }[]; costToday: unknown };
    expect(results.days).toHaveLength(7);
    expect(results.solvedAlone + results.handedOver).toBe(results.conversations);
    expect(results.costToday).toEqual({ spent: "0.0124", limit: "1.0000" });
  });
});
