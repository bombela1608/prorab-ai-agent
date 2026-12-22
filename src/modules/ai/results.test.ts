import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// aiResults and aiRuns (PILOT-B3, decided on #411), through the staff endpoint as /settings/assistant reads them.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const RESULTS = "query($period: DateTimeRange!) { aiResults(period: $period) { conversations solvedAlone } }";
const RUNS = `query($conversationId: ID, $agentId: ID, $period: DateTimeRange, $first: Int, $after: String) {
  aiRuns(conversationId: $conversationId, agentId: $agentId, period: $period, first: $first, after: $after) {
    nodes { id version createdAt updatedAt conversation { id } agent { id name } model promptVersion confidence outcome cost { amount currency } latencyMs
      citations { documentTitle excerpt score } toolCalls { id tool arguments result } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const PERIOD = { from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z" };
const IN_PERIOD = new Date("2026-12-03T12:00:00Z");

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
let agentId: string;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);

type Shape = { createdAt?: Date; audience?: string; status?: string; spam?: boolean; answers?: ("ai" | "staff" | "ai-note")[]; handoff?: boolean };

/** A conversation of a visitor as the inbox stores it, with the answers and handover it is given. */
async function conversation({ createdAt = IN_PERIOD, audience = "customer", status = "received", spam = false, answers = [], handoff = false }: Shape) {
  const id = newId();
  await owner.conversation.create({ data: { id, tenantId: company.id, audience, status, isSpam: spam, visitorName: "Vera Visitor", lastMessageAt: createdAt, createdAt } });
  await owner.message.create({ data: { id: newId(), tenantId: company.id, conversationId: id, authorType: "customer", channel: "web", body: "Do you clean gutters?", createdAt } });
  for (const answer of answers) {
    await owner.message.create({
      data: { id: newId(), tenantId: company.id, conversationId: id, authorType: answer === "staff" ? "staff" : "ai", isInternal: answer === "ai-note", channel: "web", body: "Yes, we do.", createdAt },
    });
  }
  if (handoff) {
    await owner.handoff.create({ data: { id: newId(), tenantId: company.id, conversationId: id, reason: "requested", summary: "Wants a person.", requestedAt: createdAt } });
  }
  return id;
}

/** A run of the agent as the worker stores it. */
async function aiRun(data: { conversationId: string | null; createdAt: Date; costMicros: bigint; outcome?: string; confidence?: number | null }) {
  const id = newId();
  await owner.aiRun.create({
    data: {
      id,
      tenantId: company.id,
      aiAgentId: agentId,
      conversationId: data.conversationId,
      model: "fake-model",
      promptVersion: "b3.3",
      confidence: data.confidence ?? null,
      outcome: data.outcome ?? "replied",
      inputTokens: 900,
      outputTokens: 120,
      costMicros: data.costMicros,
      latencyMs: 1800,
      createdAt: data.createdAt,
    },
  });
  return id;
}

/** A passage of a published document, as the knowledge worker stores it; the embedding is not read here. */
async function passage(title: string) {
  const member = await owner.membership.findFirstOrThrow({ where: { tenantId: company.id } });
  const fileId = newId();
  await owner.fileObject.create({
    data: { id: fileId, tenantId: company.id, storageKey: `knowledge/${fileId}`, name: "gutters.md", mimeType: "text/markdown", sizeBytes: BigInt(64), uploadedByType: "member", uploadedById: member.id },
  });
  const documentId = newId();
  const versionId = newId();
  await owner.knowledgeDocument.create({ data: { id: documentId, tenantId: company.id, title, audience: "customer" } });
  await owner.knowledgeDocumentVersion.create({
    data: { id: versionId, tenantId: company.id, documentId, versionNo: 1, fileId, status: "published", checksum: "test", uploadedBy: member.id, publishedAt: new Date() },
  });
  const chunkId = newId();
  await owner.$executeRawUnsafe(
    `INSERT INTO knowledge_chunk (id, tenant_id, version_id, position, content, embedding, embedding_model) VALUES ($1::uuid, $2::uuid, $3::uuid, 0, $4, array_fill(0, ARRAY[1024])::vector, 'test')`,
    chunkId,
    company.id,
    versionId,
    "We clean gutters in spring and fall.",
  );
  return chunkId;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ada Results");
  specialist = await createLogin(owner, "Sam Results");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, specialist, "specialist");
  agentId = (await run("{ aiAgents { id } }")).data!.aiAgents[0].id;
});

describe("aiResults", () => {
  it("counts the conversations started in the period without spam, and those AI solved alone", async () => {
    await conversation({ answers: ["ai"] }); // solved alone
    await conversation({ answers: ["ai", "ai"] }); // solved alone, counted once
    await conversation({ answers: ["ai"], handoff: true }); // handed over
    await conversation({ answers: ["staff"] }); // answered by a person
    await conversation({ answers: ["ai", "staff"] }); // a member answered after AI: a handover too
    await conversation({ answers: ["ai"], status: "human_queued" }); // waits for a person
    await conversation({ answers: ["ai"], status: "human_active" }); // a person holds it
    await conversation({ answers: ["ai"], status: "waiting_customer" }); // AI waits for the customer: still solved alone
    await conversation({ answers: ["ai-note"] }); // a note of AI is no answer
    await conversation({}); // not answered yet
    await conversation({ answers: ["ai"], spam: true }); // spam: not counted
    await conversation({ answers: ["ai"], createdAt: new Date("2026-11-30T23:59:59Z") }); // before the period
    await conversation({ answers: ["ai"], createdAt: new Date(PERIOD.to) }); // the end of the period is outside it
    await conversation({ answers: ["ai"], audience: "staff" }); // the assistant of the team: not a customer conversation

    const answer = await run(RESULTS, { period: PERIOD });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.aiResults).toEqual({ conversations: 10, solvedAlone: 3 });
  });

  it("gives zeros for a period without conversations", async () => {
    expect((await run(RESULTS, { period: { from: "2025-01-01T00:00:00Z", to: "2025-01-08T00:00:00Z" } })).data!.aiResults).toEqual({ conversations: 0, solvedAlone: 0 });
  });

  it("refuses a period that does not start before it ends, and a person without ai.read", async () => {
    expect((await run(RESULTS, { period: { from: PERIOD.to, to: PERIOD.from } })).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run(RESULTS, { period: { from: PERIOD.from, to: PERIOD.from } })).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run(RESULTS, { period: PERIOD }, specialist)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });
});

describe("aiRuns", () => {
  let conversationId: string;
  let answered: string;
  let tried: string;

  beforeAll(async () => {
    conversationId = await conversation({ answers: ["ai"], createdAt: new Date("2026-12-10T10:00:00Z") });
    answered = await aiRun({ conversationId, createdAt: new Date("2026-12-10T10:00:05Z"), costMicros: BigInt(25_000), confidence: 0.82 });
    await owner.aiToolCall.create({
      data: { id: newId(), tenantId: company.id, aiRunId: answered, position: 0, tool: "list_services", arguments: { search: "gutter" }, result: { services: [{ name: "Gutter check" }] } },
    });
    const chunkId = await passage("Gutter care");
    await owner.aiCitation.create({ data: { id: newId(), tenantId: company.id, aiRunId: answered, chunkId, toolCallPosition: 0, excerpt: "We clean gutters in spring and fall.", score: 0.71 } });
    await owner.aiCitation.create({ data: { id: newId(), tenantId: company.id, aiRunId: answered, chunkId: null, toolCallPosition: 0, excerpt: "We clean gutters in spring.", score: 0.64 } });
    // The test chat of the settings: no conversation, and less than a cent.
    tried = await aiRun({ conversationId: null, createdAt: new Date("2026-12-10T11:00:00Z"), costMicros: BigInt(1_500), outcome: "handed_off" });
  });

  it("lists the runs newest first, with their conversation, agent, cost in cents, tool calls and passages", async () => {
    const answer = await run(RUNS, { period: { from: "2026-12-10T00:00:00Z", to: "2026-12-11T00:00:00Z" } });
    expect(answer.errors).toBeUndefined();
    const { nodes, totalCount, pageInfo } = answer.data!.aiRuns;
    expect(totalCount).toBe(2);
    expect(pageInfo.hasNextPage).toBe(false);
    expect(nodes.map((node: { id: string }) => node.id)).toEqual([tried, answered]);
    expect(nodes[0]).toMatchObject({ conversation: null, outcome: "handed_off", confidence: null, cost: { amount: "1", currency: "USD" }, citations: [], toolCalls: [] });
    expect(nodes[1]).toEqual({
      id: answered,
      version: 1,
      createdAt: "2026-12-10T10:00:05.000Z",
      updatedAt: "2026-12-10T10:00:05.000Z",
      conversation: { id: conversationId },
      agent: { id: agentId, name: "Assistant" },
      model: "fake-model",
      promptVersion: "b3.3",
      confidence: 0.82,
      outcome: "replied",
      // 2.5 cents, rounded up.
      cost: { amount: "3", currency: "USD" },
      latencyMs: 1800,
      // The title comes from the document of the passage; a passage of a deleted document keeps its text without a title.
      citations: [
        { documentTitle: "Gutter care", excerpt: "We clean gutters in spring and fall.", score: 0.71 },
        { documentTitle: "", excerpt: "We clean gutters in spring.", score: 0.64 },
      ],
      toolCalls: [{ id: expect.any(String), tool: "list_services", arguments: { search: "gutter" }, result: { services: [{ name: "Gutter check" }] } }],
    });
  });

  it("filters by conversation and agent, and pages with after", async () => {
    const one = (await run(RUNS, { conversationId })).data!.aiRuns;
    expect(one.nodes.map((node: { id: string }) => node.id)).toEqual([answered]);
    expect(one.totalCount).toBe(1);

    const other = (await run(RUNS, { agentId: newId() })).data!.aiRuns;
    expect(other).toMatchObject({ nodes: [], totalCount: 0 });

    const page = (await run(RUNS, { agentId, first: 1 })).data!.aiRuns;
    expect(page.nodes.map((node: { id: string }) => node.id)).toEqual([tried]);
    expect(page.pageInfo.hasNextPage).toBe(true);
    const next = (await run(RUNS, { agentId, first: 1, after: page.pageInfo.endCursor })).data!.aiRuns;
    expect(next.nodes.map((node: { id: string }) => node.id)).toEqual([answered]);
  });

  it("refuses an id that is not one, and a person without ai.read", async () => {
    expect((await run(RUNS, { conversationId: "nope" })).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run(RUNS, { after: "nope" })).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run(RUNS, {}, specialist)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });
});
