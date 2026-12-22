import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock, storeOf } from "./api";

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
});

describe("the test chat of the mock", () => {
  const TRY = `mutation($id: ID!, $input: AiAgentInput!, $messages: [AiTryMessage!]!) {
    aiAgentTry(id: $id, input: $input, messages: $messages) {
      aiTry { body handoffReason citations { documentTitle excerpt }
        proposal { action state services startsAt timeZone address price { amount currency } missing } }
      errors { code reason field }
    }
  }`;
  /** How many records of each type the company has, to see that the test chat stores nothing. */
  const counts = () => Object.fromEntries(["SalesOrder", "Appointment", "Customer", "Conversation", "AiAgent"].map((type) => [type, storeOf(mockSession("alpha", "Owner")!.tenantId).all(type).length]));
  const ask = async (body: string, input: Record<string, unknown> = {}, before: { fromCustomer: boolean; body: string }[] = []) =>
    (await run(TRY, { id: (await agent()).id, input, messages: [...before, { fromCustomer: true, body }] })).data!.aiAgentTry as {
      aiTry: { body: string; handoffReason: string | null; citations: { documentTitle: string }[]; proposal: Record<string, unknown> | null } | null;
      errors: { code: string; reason: string | null; field: string[] | null }[];
    };

  it("names the price of a service from the list of services and shows a card for the next workday, without booking", async () => {
    const before = counts();
    const answer = await ask("How much is drain cleaning?", { name: "Dina", tone: "formal" });
    expect(answer.errors).toEqual([]);
    expect(answer.aiTry!.body).toBe("Good day. I am Dina. Drain cleaning costs $140.00. Please check the time below and confirm.");
    const card = answer.aiTry!.proposal!;
    expect(card).toMatchObject({ action: "BOOK", state: "OPEN", services: ["Drain cleaning"], timeZone: "America/Los_Angeles", address: null, price: { amount: "14000", currency: "USD" }, missing: ["NAME", "PHONE"] });
    const start = new Date(String(card.startsAt));
    expect(start.getTime()).toBeGreaterThan(Date.now());
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).format(start)).toMatch(/^(Mon|Tue|Wed|Thu|Fri) 10:00$/);
    expect(counts()).toEqual(before);
  });

  it("uses the unsaved settings and leaves the saved agent as it was", async () => {
    const answer = await ask("Is there a warranty on the repair?", { name: "Max", tone: "formal" }, [{ fromCustomer: true, body: "Hello" }, { fromCustomer: false, body: "Hello!" }]);
    expect(answer.aiTry!.body).toBe("Good day. Every repair has a warranty of 12 months on parts and work.");
    expect(answer.aiTry!.citations.map((citation) => citation.documentTitle)).toContain("Warranty policy");
    expect(await agent()).toMatchObject({ version: 1 });
    expect((await run(AGENTS)).data!.aiAgents).toEqual([expect.objectContaining({ name: "Assistant", tone: "friendly" })]);
  });

  it("never cites a document for staff", async () => {
    const answer = await ask("Do staff call the office before a visit on Sundays for emergencies?");
    expect(answer.aiTry!.citations.map((citation) => citation.documentTitle)).not.toContain("Staff handbook");
  });

  it("asks a person when it has no answer", async () => {
    const answer = await ask("Can you fix a submarine?", { tone: "neutral" });
    expect(answer.aiTry).toMatchObject({ body: "I am Assistant. I do not know this yet. I will ask a person from the team.", handoffReason: "no_answer", proposal: null, citations: [] });
  });

  it("refuses settings that cannot be saved and a chat that does not end with a question", async () => {
    expect((await ask("Hello", { tone: "funny" })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "tone"] }]);
    const result = await run(TRY, { id: (await agent()).id, input: {}, messages: [{ fromCustomer: false, body: "Hello" }] });
    expect((result.data!.aiAgentTry as { errors: unknown[] }).errors).toEqual([{ code: "VALIDATION", reason: "no_question", field: ["messages"] }]);
  });

  it("is not open to a specialist", async () => {
    const result = await run(TRY, { id: (await agent()).id, input: {}, messages: [{ fromCustomer: true, body: "Hi" }] }, "Specialist");
    expect(result.errors?.[0].message).toBe("The permission ai.manage is missing.");
  });
});

describe("the results of AI in the mock", () => {
  const RESULTS = "query($period: DateTimeRange!) { aiResults(period: $period) { conversations solvedAlone } }";
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const lastWeek = () => ({ from: new Date(Date.now() - WEEK_MS).toISOString(), to: new Date(Date.now() + 60_000).toISOString() });

  it("counts the conversations of the period, and as solved alone only those that AI answered without a person", async () => {
    // Alpha: waiting for a person after AI, with AI only, with a colleague, and resolved by a colleague.
    expect((await run(RESULTS, { period: lastWeek() })).data!.aiResults).toEqual({ conversations: 4, solvedAlone: 1 });
  });

  it("leaves out conversations created outside the period", async () => {
    const before = { from: new Date(Date.now() - 2 * WEEK_MS).toISOString(), to: new Date(Date.now() - WEEK_MS).toISOString() };
    expect((await run(RESULTS, { period: before })).data!.aiResults).toEqual({ conversations: 0, solvedAlone: 0 });
  });

  it("stops counting a conversation as solved alone once it is handed over", async () => {
    const store = storeOf(mockSession("alpha", "Owner")!.tenantId);
    const withAi = store.all("Conversation").find((record) => record.status === "AI_ACTIVE")!;
    withAi.handoff = { __typename: "Handoff", id: "handoff-1", reason: "asked_for_person", summary: "", requestedAt: new Date().toISOString(), acceptedBy: null, acceptedAt: null };
    expect((await run(RESULTS, { period: lastWeek() })).data!.aiResults).toEqual({ conversations: 4, solvedAlone: 0 });
  });

  it("is not open to a specialist", async () => {
    expect((await run(RESULTS, { period: lastWeek() }, "Specialist")).errors?.[0].message).toBe("The permission ai.read is missing.");
  });
});
