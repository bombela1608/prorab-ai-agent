import { beforeEach, describe, expect, it } from "vitest";
import { execute, parse } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// PILOT-F4: alpha has example quotes in every view of the list, filtered by status like the server.

const context = (): GraphQLContext => ({ requestId: "t", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null });

async function quotes(status?: string[]) {
  const result = await execute({
    schema: mockStaffSchema,
    document: parse("query ($status: [QuoteStatus!]) { quotes(status: $status) { totalCount nodes { number revision status validUntil customer { displayName } total { amount } } } }"),
    variableValues: { status },
    contextValue: context(),
  });
  expect(result.errors).toBeUndefined();
  return (result.data as { quotes: { totalCount: number; nodes: { number: string; revision: number; status: string; validUntil: string; customer: { displayName: string } }[] } }).quotes;
}

beforeEach(() => resetMock());

describe("the example quotes of alpha", () => {
  it("fill each view of the list", async () => {
    for (const status of [["DRAFT", "SENT"], ["PENDING_APPROVAL"], ["ACCEPTED"], ["DECLINED", "EXPIRED", "SUPERSEDED", "WITHDRAWN"]]) {
      const found = await quotes(status);
      expect(found.totalCount, status.join()).toBeGreaterThan(0);
      expect(found.nodes.every((quote) => status.includes(quote.status))).toBe(true);
    }
  });

  it("have a customer, a last day, and a replaced quote with its second revision under the same number", async () => {
    const all = (await quotes()).nodes;
    expect(all.every((quote) => quote.customer.displayName && /^\d{4}-\d{2}-\d{2}$/.test(quote.validUntil))).toBe(true);
    const replaced = all.find((quote) => quote.status === "SUPERSEDED");
    expect(all.find((quote) => quote.number === replaced?.number && quote.revision === 2)?.status).toBe("SENT");
  });
});

const SAVE = `mutation ($id: ID, $input: QuoteInput!, $version: Int) {
  quoteSave(id: $id, input: $input, version: $version) { quote { id version status lines { description total { amount } } total { amount } } errors { code reason } }
}`;

async function run(query: string, variables: Record<string, unknown>) {
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: context() });
  expect(result.errors).toBeUndefined();
  return result.data as Record<string, { quote: { id: string; version: number; lines: { description: string; total: { amount: string } }[]; total: { amount: string } } | null; errors: { code: string; reason: string | null }[] }>;
}

describe("quoteSave of the mock (PILOT-F4.2)", () => {
  async function aDraft() {
    const draft = (await run("{ quotes(status: [DRAFT]) { nodes { id version customer { id } location { id } lines { catalogItem { id } } } } }", {})) as unknown as {
      quotes: { nodes: { id: string; version: number; customer: { id: string }; location: { id: string }; lines: { catalogItem: { id: string } }[] }[] };
    };
    return draft.quotes.nodes[0];
  }

  it("prices the lines of a draft like an order and counts the version up", async () => {
    const draft = await aDraft();
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: draft.lines[0].catalogItem.id, quantity: "2", unitPrice: { amount: "10000", currency: "USD" } }] };
    const saved = (await run(SAVE, { id: draft.id, input, version: draft.version })).quoteSave;
    expect(saved.errors).toEqual([]);
    expect(saved.quote?.version).toBe(draft.version + 1);
    expect(saved.quote?.lines.map((line) => line.total.amount)).toEqual(["20000"]);
  });

  it("refuses an old version with the quote as it is now, so the editor can ask", async () => {
    const draft = await aDraft();
    const input = { customerId: draft.customer.id, locationId: draft.location.id, lines: [{ catalogItemId: draft.lines[0].catalogItem.id, quantity: "1" }] };
    await run(SAVE, { id: draft.id, input, version: draft.version });
    const late = (await run(SAVE, { id: draft.id, input: { ...input, lines: [{ ...input.lines[0], quantity: "3" }] }, version: draft.version })).quoteSave;
    expect(late.errors).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
    expect(late.quote?.version).toBe(draft.version + 1);
  });
});
